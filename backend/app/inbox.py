"""Read payer emails from the team mailbox (IMAP, the same Google account and app password used for sending).

Off until an admin turns it on in Settings. The app only reads (BODY.PEEK, so nothing is marked as read) and
never deletes or moves mail. An email is kept only when it names one of our providers (NPI, name, or a
reference / payer ID we recorded); for everything else only its Message-ID is stored, so it is not read again.
Every suggested change waits for a person to confirm it in the Inbox page.
"""
import email
import imaplib
import json
import re
from datetime import date, datetime, timedelta, timezone
from email.header import decode_header, make_header
from email.utils import parseaddr, parsedate_to_datetime

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from . import ai
from .config import settings
from .models import Enrollment, InboundEmail, Provider
from .payers import PAYERS
from .services import get_setting, log, set_setting

IMAP_HOST = "imap.gmail.com"
DAYS_BACK = 14
MAX_PER_SYNC = 200

# Words in the sender address or subject that point to a payer (index into PAYERS).
PAYER_HINTS = {
    0: ["novitas", "noridian", "palmetto", "cgs", "wps", "ngs", "fcso", "pecos", "cms.hhs.gov", "medicare"],
    2: ["uhc.com", "unitedhealthcare", "optum.com"], 3: ["aetna.com", "aetna"], 4: ["cigna"], 5: ["bcbs", "blue cross", "anthem"],
    6: ["humana.com", "humana"], 7: ["molina"], 8: ["ambetter", "centene"], 9: ["tricare", "humanamilitary", "triwest"],
    11: ["railroad", "rrb", "palmettogba"], 13: ["mprime", "maryland medicaid", "health.maryland.gov"], 15: ["dcpdms", "dhcf", "dc medicaid"],
    17: ["aetnabetterhealth"], 18: ["jhhc", "hopkins", "priority partners"], 19: ["carefirst"], 20: ["wellpoint", "amerigroup"],
    21: ["medstar"], 22: ["marylandphysicianscare", "maryland physicians care"], 23: ["multiplan", "claritev"], 24: ["optum serve", "vacommunitycare", "community care network"],
}
KIND_WORDS = [
    ("rejection", ["not approved", "unable to approve", "has been denied", "application is denied", "we are unable to offer", "declined", "denial"]),
    ("panel_closed", ["panel is closed", "network is closed", "not accepting new providers", "network is currently full", "closed panel"]),
    ("approval", ["approved", "welcome to the network", "now participating", "credentialing is complete", "effective date", "ptan"]),
    ("info_request", ["additional information", "missing information", "please provide", "incomplete application", "development letter", "we need the following", "outstanding items"]),
    ("received", ["received your application", "we have received", "acknowledg", "application is in process", "under review", "tracking number"]),
]
REF_RE = re.compile(r"\b(?:reference|ref|tracking|case|application|request)\s*(?:#|number|no\.?|id)?\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{4,})", re.I)
ID_RE = re.compile(r"\b(?:PTAN|provider\s*(?:ID|number|#)|medicaid\s*(?:ID|number))\s*[:#]?\s*([A-Z0-9-]{4,})", re.I)
DATE_RE = re.compile(r"effective\s*(?:date)?\s*(?:of|:|is|on)?\s*([A-Z][a-z]+ \d{1,2},? \d{4}|\d{1,2}/\d{1,2}/\d{2,4}|\d{4}-\d{2}-\d{2})", re.I)
NPI_RE = re.compile(r"\b(\d{10})\b")


class InboxError(Exception):
    pass


def enabled(db: Session) -> bool:
    return get_setting(db, "inbox_enabled") == "true" and bool(settings.smtp_user and settings.smtp_password)


def _text(msg: email.message.Message) -> str:
    parts = []
    for part in msg.walk() if msg.is_multipart() else [msg]:
        if part.get_content_type() == "text/plain" and not part.get_filename():
            try:
                parts.append(part.get_payload(decode=True).decode(part.get_content_charset() or "utf-8", "replace"))
            except Exception:
                pass
    if not parts:  # html only
        for part in msg.walk() if msg.is_multipart() else [msg]:
            if part.get_content_type() == "text/html":
                html = part.get_payload(decode=True).decode(part.get_content_charset() or "utf-8", "replace")
                parts.append(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html)))
    return "\n".join(parts).strip()[:20000]


def _date(s: str) -> str:
    for fmt in ("%B %d, %Y", "%B %d %Y", "%m/%d/%Y", "%m/%d/%y", "%Y-%m-%d"):
        try:
            return datetime.strptime(s.strip(), fmt).date().isoformat()
        except ValueError:
            continue
    return ""


def analyse(subject: str, sender: str, body: str, providers: list[Provider]) -> dict | None:
    """Work out which provider and enrollment an email is about and what it says. None: not about our providers."""
    hay = f"{subject}\n{body}"
    low = hay.lower()
    who = f"{sender} {subject}".lower()
    payers = [j for j, words in PAYER_HINTS.items() if any(w in who for w in words)] or \
             [j for j, words in PAYER_HINTS.items() if any(w in low for w in words)]
    refs = {m.upper() for m in REF_RE.findall(hay)}
    ids = {m.upper() for m in ID_RE.findall(hay)}
    npis = set(NPI_RE.findall(hay))

    best, how, conf = None, "", "low"
    for p in providers:
        for e in p.enrollments:
            if e.submission_ref and e.submission_ref.upper() in refs | {w.upper() for w in re.findall(r"[A-Za-z0-9-]{5,}", hay)}:
                return _result(p, e, "high", f"Reference {e.submission_ref} matches this enrollment", subject, hay, low, refs, ids)
            if e.payer_provider_id and e.payer_provider_id.upper() in ids:
                return _result(p, e, "high", f"Payer ID {e.payer_provider_id} matches this enrollment", subject, hay, low, refs, ids)
        named = p.npi and p.npi in npis
        last = p.name.replace("Dr. ", "").split()[-1].lower() if p.name else ""
        first = p.name.replace("Dr. ", "").split()[0].lower() if p.name else ""
        by_name = last and len(last) > 2 and re.search(rf"\b{re.escape(last)}\b", low) and re.search(rf"\b{re.escape(first)}\b", low)
        if named or by_name:
            cands = [e for e in p.enrollments if e.payer in payers] if payers else []
            open_ = [e for e in cands if e.stage not in (5,)] or cands
            if len(open_) == 1:
                c = "high" if named else "medium"
                return _result(p, open_[0], c, ("NPI " + p.npi if named else "Provider name") + f" and payer {PAYERS[open_[0].payer]}", subject, hay, low, refs, ids)
            if best is None:
                best, how = p, ("NPI " + p.npi if named else "Provider name") + (", payer not clear" if not open_ else ", several enrollments with this payer")
    if best:
        return _result(best, None, conf, how, subject, hay, low, refs, ids)
    return None


def _result(p, e, conf, how, subject, hay, low, refs, ids) -> dict:
    kind = next((k for k, words in KIND_WORDS if any(w in low for w in words)), "other")
    eff = DATE_RE.search(hay)
    reason = ""
    if kind in ("rejection", "panel_closed"):
        sent = re.split(r"(?<=[.!?])\s+", hay)
        reason = next((s.strip() for s in sent if any(w in s.lower() for w in ("because", "reason", "due to", "not accepting", "closed", "denied"))), "")[:400]
    return {"provider_id": p.id, "enrollment_id": e.id if e else None, "confidence": conf, "match_note": how, "kind": kind,
            "extracted": {"reference": sorted(refs)[0] if refs else "", "payer_provider_id": sorted(ids)[0] if ids else "",
                          "effective_date": _date(eff.group(1)) if eff else "", "reason": reason}}


def sync(db: Session, who: str = "Inbox check") -> dict:
    if not settings.smtp_user or not settings.smtp_password:
        raise InboxError("The email account is not set up (SMTP_USER and SMTP_PASSWORD in backend/.env)")
    try:
        m = imaplib.IMAP4_SSL(IMAP_HOST, timeout=30)
        m.login(settings.smtp_user, settings.smtp_password.replace(" ", ""))
    except imaplib.IMAP4.error:
        raise InboxError("Google refused the sign-in. In Gmail settings, turn on IMAP, and check the app password.") from None
    except OSError as e:
        raise InboxError(f"Could not reach the mail server ({e}).") from None
    providers = db.scalars(select(Provider).where(Provider.archived_at.is_(None)).options(selectinload(Provider.enrollments))).all()
    seen = set(db.scalars(select(InboundEmail.message_id)))
    new = kept = 0
    try:
        m.select("INBOX", readonly=True)
        since = (date.today() - timedelta(days=DAYS_BACK)).strftime("%d-%b-%Y")
        typ, data = m.search(None, f"(SINCE {since})")
        ids = (data[0].split() if data and data[0] else [])[-MAX_PER_SYNC:]
        for num in ids:
            typ, hdr = m.fetch(num, "(BODY.PEEK[HEADER.FIELDS (MESSAGE-ID)])")
            mid = email.message_from_bytes(hdr[0][1]).get("Message-ID", "").strip() if hdr and hdr[0] else ""
            if not mid or mid in seen:
                continue
            typ, raw = m.fetch(num, "(BODY.PEEK[])")
            msg = email.message_from_bytes(raw[0][1])
            subject = str(make_header(decode_header(msg.get("Subject", ""))))[:500]
            sender = parseaddr(msg.get("From", ""))[1][:255]
            if sender.lower() == settings.smtp_user.lower():
                db.add(InboundEmail(message_id=mid[:255], status="ignored"))  # our own sent copies
                seen.add(mid)
                continue
            body = _text(msg)
            try:
                when = parsedate_to_datetime(msg.get("Date"))
            except (TypeError, ValueError):
                when = None
            found = analyse(subject, sender, body, providers)
            new += 1
            if not found:
                db.add(InboundEmail(message_id=mid[:255], status="ignored"))  # not about our providers: keep nothing else
            else:
                if ai.ai_live():
                    try:
                        found = {**found, **ai.read_payer_email(db, get_setting(db, "ai_model"), subject, body, found)}
                    except ai.AIError:
                        pass
                db.add(InboundEmail(message_id=mid[:255], from_addr=sender, subject=subject, received_at=when, body=body,
                                    provider_id=found["provider_id"], enrollment_id=found["enrollment_id"], kind=found["kind"],
                                    extracted=json.dumps(found["extracted"]), confidence=found["confidence"], match_note=found["match_note"][:500]))
                kept += 1
            seen.add(mid)
            db.commit()
    finally:
        try:
            m.logout()
        except Exception:
            pass
    set_setting(db, "inbox_last_sync", datetime.now(timezone.utc).isoformat())
    if kept:
        log(db, who, f"Inbox: {kept} payer email{'s' if kept != 1 else ''} to review", "/inbox")
    db.commit()
    return {"checked": new, "kept": kept}
