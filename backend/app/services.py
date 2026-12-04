"""Shared helpers: activity, audit, settings, follow-ups and JSON shapes."""
import json
from datetime import date, datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import ai
from .models import Activity, AppSetting, AuditLog, Document, Enrollment, EnrollmentEvent, FollowUp, Provider, User, utcnow
from .payers import AI_MODELS, PAYERS, PLAYBOOKS, STAGES

DEFAULT_SETTINGS = {
    "ai_model": "sonnet",
    "mask_sensitive": "true",
    "require_mfa": "false",
    "company_name": "[YOUR COMPANY]",
    "default_tin": "",
    "default_address": "",
    "inbox_enabled": "false",
    "provider_access": "all",  # all | assigned (see access.py)
    "ext_session_hours": "8",  # Chrome extension sign-in lasts at most this long
    "ext_idle_minutes": "30",  # and ends after this many minutes without use
    "ext_tin_roles": "admin,manager,specialist",  # who may reveal the Tax ID in the extension (after confirming)
}


def get_setting(db: Session, key: str) -> str:
    row = db.get(AppSetting, key)
    return row.value if row else DEFAULT_SETTINGS.get(key, "")


def set_setting(db: Session, key: str, value: str) -> None:
    row = db.get(AppSetting, key)
    if row:
        row.value = value
    else:
        db.add(AppSetting(key=key, value=value))


def all_settings(db: Session) -> dict:
    return {k: get_setting(db, k) for k in DEFAULT_SETTINGS}


def log(db: Session, who: str, what: str, link: str = "") -> None:
    db.add(Activity(who=who, what=what, link=link))


def audit(db: Session, who: str, action: str, ip: str = "") -> None:
    db.add(AuditLog(who=who, action=action, ip=ip))


def event(db: Session, e: Enrollment, text: str, who: str = "System") -> None:
    db.add(EnrollmentEvent(enrollment_id=e.id, text=text, who=who))


def iso(d) -> str | None:
    if d is None:
        return None
    if isinstance(d, datetime):
        if d.tzinfo is None:
            d = d.replace(tzinfo=timezone.utc)
        return d.isoformat()
    return d.isoformat()


def days_left(d: date | None) -> int | None:
    return (d - date.today()).days if d else None


def days_pending(e: Enrollment) -> int:
    return (date.today() - e.submitted_on).days if e.submitted_on and 3 <= e.stage < 5 else 0


def parse_date(s: str | None) -> date | None:
    if not s:
        return None
    try:
        return date.fromisoformat(s[:10])
    except ValueError:
        return None


# ---------- shapes ----------
def _doc_warnings(d: Document) -> list[str]:
    try:
        w = json.loads(d.extracted_json or "{}").get("name_warning")
    except ValueError:
        w = ""
    return [w] if w else []


def doc_out(d: Document) -> dict:
    return {
        "id": d.id, "provider_id": d.provider_id, "doc_type": d.doc_type, "filename": d.filename, "has_file": bool(d.stored_name),
        "number": d.number, "expires_on": iso(d.expires_on), "days_left": days_left(d.expires_on),
        "extracted_by": d.extracted_by, "extracted": json.loads(d.extracted_json) if d.extracted_json else None,
        "renewal_requested": d.renewal_requested, "uploaded_at": iso(d.uploaded_at), "issuer": d.issuer, "details": d.details,
        "replaces_id": d.replaces_id, "warnings": _doc_warnings(d),
    }


def enr_href(e: Enrollment) -> str:
    return f"/enrollments/{e.provider_id}/{e.payer}" + (f"?state={e.state}" if e.state else "")


def enr_name(e: Enrollment) -> str:
    """Payer name, plus the state for an extra-state enrollment: "Medicare: Individual (VA)"."""
    return PAYERS[e.payer] + (f" ({e.state})" if e.state else "")


def enr_out(e: Enrollment) -> dict:
    return {
        "id": e.id, "provider_id": e.provider_id, "payer": e.payer, "payer_name": enr_name(e), "stage": e.stage,
        "state": e.state, "href": enr_href(e),
        "stage_name": STAGES[e.stage], "payer_status": e.payer_status, "submission_ref": e.submission_ref, "signature_sent_on": iso(e.signature_sent_on), "signature_received_on": iso(e.signature_received_on), "caqh_authorized": e.caqh_status == "authorized", "caqh_status": e.caqh_status, "submitted_on": iso(e.submitted_on), "recred_due": iso(e.recred_due), "recred_days": days_left(e.recred_due),
        "days": days_pending(e), "last_checked": iso(e.last_checked), "payer_provider_id": e.payer_provider_id,
        "effective_on": iso(e.effective_on), "denied": e.denied,
        "retry_on": iso(e.retry_on), "retry_days": days_left(e.retry_on),
    }


def doc_of(p: Provider, doc_type: str) -> Document | None:
    docs = [d for d in p.documents if d.doc_type == doc_type]
    return max(docs, key=lambda d: d.uploaded_at) if docs else None


def next_expiry(p: Provider) -> dict | None:
    docs = [d for d in p.documents if d.expires_on]
    if not docs:
        return None
    d = min(docs, key=lambda d: d.expires_on)
    return {"doc_type": d.doc_type, "days_left": days_left(d.expires_on)}


def provider_summary(p: Provider) -> dict:
    return {
        "id": p.id, "name": p.name, "specialty": p.specialty, "npi": p.npi, "state": p.state,
        "group_name": p.group.name if p.group else "", "npi_check_result": json.loads(p.npi_check)["result"] if p.npi_check else "",
        "approved": sum(1 for e in p.enrollments if e.stage == 5), "enrollments": len(p.enrollments),
        "next_expiry": next_expiry(p),
    }


def application_form(db: Session, p: Provider, state: str = "") -> list[dict]:
    """The fields AI pre-fills into a payer application, with where each came from."""
    lic, dea, coi = doc_of(p, "State medical license"), doc_of(p, "DEA certificate"), doc_of(p, "Malpractice COI")
    want = (state or p.state or "").upper()
    states = [x for x in p.licenses if x.kind == "State license" and x.status != "inactive"]
    lrow = next((x for x in states if x.state == want), None) or next((x for x in states if x.is_primary), None)
    others = [f"{x.state} {x.number}" + (f" (exp {x.expires_on})" if x.expires_on else "") for x in states if x is not lrow]
    lic_src = ""
    if lrow:
        lic_src = ("Verified: " + lrow.verify_note[:60]) if lrow.verified_at else "License record, not verified yet"
    g = p.group
    tin = p.tin or (g.tin if g else "") or get_setting(db, "default_tin")
    tin_src = "Provider" if p.tin else "Group" if g and g.tin else "Practice settings"
    addr = p.practice_address or (g.address if g else "") or get_setting(db, "default_address")
    addr_src = "Provider" if p.practice_address else "Group" if g and g.address else "Practice settings"
    chk = json.loads(p.npi_check) if p.npi_check else None
    npi_src = "Not checked in NPPES" if not chk else {"ok": "NPPES verified", "warn": "NPPES: review differences", "bad": "NPPES: problem"}[chk["result"]]
    gsrc = ("NPPES verified" if g.npi_verified_at else "Group: not checked in NPPES") if g else "Solo: no group"

    def src(d: Document | None) -> str:
        return d.filename or d.doc_type if d else "Missing: upload document"

    return [
        {"label": "Legal name", "value": p.name, "source": "Master profile"},
        {"label": "NPI (individual)", "value": p.npi, "source": npi_src},
        {"label": "Group / practice name", "value": g.name if g else "Solo provider", "source": "Group" if g else "Solo: no group"},
        {"label": "Group NPI (organization)", "value": g.npi if g else "Not applicable", "source": gsrc},
        {"label": "Specialty / taxonomy (individual)", "value": p.specialty, "source": "Master profile"},
        {"label": "Group taxonomy", "value": g.taxonomy if g else "Not applicable", "source": gsrc},
        {"label": "Practice state", "value": p.state, "source": "Master profile"},
        *([{"label": "Enrolling in state", "value": state, "source": "This enrollment"}] if state and state != p.state else []),
        *([{"label": f"License # ({lrow.state})", "value": lrow.number, "source": lic_src},
           {"label": "License expiry", "value": iso(lrow.expires_on) or "", "source": lic_src}] if lrow else
          [{"label": "License #", "value": lic.number if lic else "", "source": src(lic)},
           {"label": "License expiry", "value": iso(lic.expires_on) if lic and lic.expires_on else "", "source": src(lic)}]),
        *([{"label": "Other state licenses", "value": "; ".join(others), "source": "License records"}] if others else []),
        {"label": "DEA #", "value": dea.number if dea else "", "source": src(dea)},
        {"label": "Malpractice policy", "value": coi.number if coi else "", "source": src(coi)},
        {"label": "Malpractice expiry", "value": iso(coi.expires_on) if coi and coi.expires_on else "", "source": src(coi)},
        {"label": "CAQH ID", "value": p.caqh_id, "source": "Master profile"},
        {"label": "Tax ID (TIN)", "value": tin, "source": tin_src},
        {"label": "Practice address", "value": addr, "source": addr_src},
    ]


# ---------- follow-ups ----------
def followup_info(db: Session, p: Provider, e: Enrollment, sender: str = "[YOUR NAME]") -> dict:
    return {
        "provider": p.name, "npi": p.npi, "specialty": p.specialty, "payer": PAYERS[e.payer],
        "submitted": e.submitted_on.strftime("%b %d, %Y") if e.submitted_on else "recently",
        "days": days_pending(e), "sender": sender, "company": get_setting(db, "company_name"),
    }


def create_followup(db: Session, e: Enrollment, user: User | None) -> FollowUp:
    info = followup_info(db, e.provider, e, user.name if user else "[YOUR NAME]")
    text, by = ai.draft_followup(db, get_setting(db, "ai_model"), info)
    f = FollowUp(enrollment_id=e.id, text=text, drafted_by=by)
    db.add(f)
    return f


def pending_followup(e: Enrollment) -> FollowUp | None:
    return next((f for f in e.followups if f.status == "pending"), None)


def followup_out(f: FollowUp) -> dict:
    e = f.enrollment
    return {
        "id": f.id, "status": f.status, "text": f.text, "drafted_by": f.drafted_by, "decided_by": f.decided_by,
        "created_at": iso(f.created_at), "decided_at": iso(f.decided_at), "provider_id": e.provider_id,
        "provider_name": e.provider.name, "provider_email": e.provider.email, "payer": e.payer,
        "payer_name": enr_name(e), "days": days_pending(e), "last_error": f.last_error, "sent_to": f.sent_to,
        "href": enr_href(e),
    }


def model_name(db: Session) -> str:
    return AI_MODELS.get(get_setting(db, "ai_model"), AI_MODELS["sonnet"])["name"]


def ensure_enrollments(db: Session, p: Provider, payers: list[int]) -> None:
    """Open an enrollment (practice state) for each chosen payer the provider does not have yet."""
    have = {e.payer for e in p.enrollments if not e.state}
    for j in sorted(set(payers)):
        if 0 <= j < len(PAYERS) and j not in have:
            p.enrollments.append(Enrollment(payer=j, stage=0, caqh_authorized=False))
    db.flush()
