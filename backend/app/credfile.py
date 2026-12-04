"""The provider's credentialing file: the 10 items payers and hospitals expect, each with a live status.

Status values: ok (done), warn (needs attention), bad (blocks submission), todo (not started), na (not needed).
"""
import calendar
import json
from datetime import date, timedelta

from .models import Provider
from . import portals
from .payers import CDS_STATES, DISCLOSURES, STATE_NOTES
from .services import days_left, doc_of, iso

GAP_DAYS = 30
HISTORY_YEARS = 5


def month_start(s: str) -> date:
    y, m = (int(x) for x in s[:7].split("-"))
    return date(y, m, 1)


def month_end(s: str) -> date:
    y, m = (int(x) for x in s[:7].split("-"))
    return date(y, m, calendar.monthrange(y, m)[1])


def work_gaps(p: Provider, today: date | None = None) -> list[dict]:
    """Unexplained gaps longer than 30 days in the last 5 years. Explained gaps are entries of kind 'gap'."""
    today = today or date.today()
    window = date(today.year - HISTORY_YEARS, today.month, 1)
    spans = sorted((w.start, w.end or today) for w in p.work_history)
    gaps, cursor = [], window
    for s, e in spans:
        if e < cursor:
            continue
        if s > cursor:
            days = (s - cursor).days
            if days > GAP_DAYS:
                gaps.append({"start": iso(cursor), "end": iso(s - timedelta(days=1)), "days": days})
        cursor = max(cursor, e + timedelta(days=1))
    if cursor <= today and (today - cursor).days > GAP_DAYS:
        gaps.append({"start": iso(cursor), "end": iso(today), "days": (today - cursor).days, "open": True})
    return gaps


def wh_out(w) -> dict:
    return {"id": w.id, "kind": w.kind, "organization": w.organization, "role": w.role, "location": w.location,
            "start": iso(w.start)[:7], "end": iso(w.end)[:7] if w.end else "", "note": w.note}


def disclosures_of(p: Provider) -> dict:
    d = json.loads(p.disclosures) if p.disclosures else {}
    d.setdefault("answers", {})
    d.setdefault("prescribes", None)
    return d


def _doc_state(d, label: str) -> tuple[str, str]:
    if not d:
        return "bad", f"No {label} on file: upload it."
    left = days_left(d.expires_on)
    if left is None:
        return "warn", f"{label} on file{(' #' + d.number) if d.number else ''}: add the expiry date."
    if left < 0:
        return "bad", f"{label} #{d.number or ': '} expired {-left} days ago: get the renewed one."
    if left <= 30:
        return "warn", f"{label} #{d.number or ': '} expires in {left} days: request the renewal."
    return "ok", f"{label} #{d.number or ': '} · valid until {iso(d.expires_on)}"


def checklist(p: Provider) -> list[dict]:
    items = []

    links = {"npi": portals._l(portals.NPPES), "license": portals.state_link(p.state, "license"), "dea": portals._l(portals.DEA),
             "caqh": portals._l(portals.CAQH), "work": portals._l(portals.CAQH), "cds": portals.state_link(p.state, "cds"),
             "disclosures": portals._l(portals.OIG)}

    def add(key, item, details, used, status, text, tab):
        items.append({"key": key, "item": item, "details": details, "used": used, "status": status, "text": text, "tab": tab,
                      "link": links.get(key)})

    # 1 NPI
    chk = json.loads(p.npi_check) if p.npi_check else None
    if not p.npi:
        st, tx = "bad", "No individual NPI entered."
    elif not chk:
        st, tx = "todo", "Click Verify NPI with NPPES on the profile."
    else:
        st = {"ok": "ok", "warn": "warn", "bad": "bad"}[chk["result"]]
        n = sum(1 for r in chk["rows"] if r["status"] in ("warn", "bad"))
        tx = "Type 1 matches NPPES" if st == "ok" else f"{n} NPPES item{'s' if n != 1 else ''} to review"
    if p.group:
        tx += f" · Type 2: {p.group.name} ({p.group.npi or 'NPI missing'})"
        if not p.group.npi and st == "ok":
            st = "warn"
    else:
        tx += " · Solo (no Type 2)"
    add("npi", "NPI (National Provider Identifier)", "Type 1: individual and Type 2: group, if applicable", "All payers", st, tx, "profile")

    # 2 State license
    lic = doc_of(p, "State medical license")
    st, tx = _doc_state(lic, "License")
    lv = json.loads(p.license_verified) if p.license_verified else None
    if st in ("ok", "warn") and lic:
        if lv and lv.get("number") == lic.number:
            if lv.get("result") != "active":
                st, tx = "bad", f"State board shows: {lv.get('result_text') or lv.get('result')} ({lv['by']}, {lv['on']})"
            else:
                tx += f" · Active & unrestricted (verified on state board by {lv['by']}, {lv['on']})"
        else:
            st = "warn" if st == "ok" else st
            tx += " · Verify active & unrestricted on the state board site, then record it."
    if lic and p.state and lic.extracted_json:
        ex = json.loads(lic.extracted_json)
        if ex.get("issuing_state") and ex["issuing_state"].upper() != p.state.upper():
            st = "warn" if st == "ok" else st
            tx += f" · License is from {ex['issuing_state'].upper()} but practice state is {p.state}."
    add("license", f"{p.state or 'State'} medical license", "Must be active and unrestricted", "All payers + hospitals", st, tx, "checklist")

    disc = disclosures_of(p)
    prescribes = disc.get("prescribes")

    # 3 DEA
    dea = doc_of(p, "DEA certificate")
    if prescribes is False:
        st, tx = "na", "Provider does not prescribe controlled substances."
    else:
        st, tx = _doc_state(dea, "DEA")
        if prescribes is None and not dea:
            st, tx = "todo", "Upload the DEA, or mark that the provider does not prescribe controlled substances (Disclosures tab)."
    add("dea", "DEA registration", "Federal; some states also require a separate CDS registration", "Controlled substance prescribing", st, tx, "documents")

    # 4 Board certification or training pathway
    board, train = doc_of(p, "Board certification"), doc_of(p, "Training certificate")
    if board:
        st, tx = _doc_state(board, "Board certificate")
        if board.issuer:
            tx += f" · {board.issuer}"
    elif train:
        st, tx = "ok", f"Not board certified: training pathway documented ({train.issuer or train.filename})."
    else:
        st, tx = "warn", "Upload the board certificate, or the residency / fellowship / program completion certificate."
    add("board", "Board certification", "Or documented training pathway", "Most commercial payers", st, tx, "documents")

    # Education & training (primary source verification contacts the school and residency program)
    dip = doc_of(p, "Diploma")
    if dip and train:
        st, tx = "ok", f"Degree ({dip.issuer or dip.filename}) and training ({train.issuer or train.filename}) on file."
    elif dip:
        st, tx = "ok" if board else "warn", f"Degree on file ({dip.issuer or dip.filename})." + ("" if board else " Add the residency / program completion certificate.")
    else:
        st, tx = "warn", "Upload the medical / nursing school diploma: payers verify it with the school."
    add("education", "Education & training", "Medical / nursing school diploma; residency or program completion", "Primary source verification", st, tx, "documents")

    # 5 CAQH
    gaps = work_gaps(p)
    left = days_left(p.caqh_attest_due)
    if not p.caqh_id:
        st, tx = "todo", "No CAQH ID yet. Create or link the ProView profile."
    elif left is None:
        st, tx = "warn", f"CAQH ID {p.caqh_id}: record the next re-attestation date."
    elif left < 0:
        st, tx = "bad", f"Re-attestation overdue by {-left} days: payers cannot see a current profile."
    elif left <= 30:
        st, tx = "warn", f"Re-attest within {left} days."
    else:
        st, tx = "ok", f"CAQH ID {p.caqh_id} · attested, next due {iso(p.caqh_attest_due)}"
    if gaps and st == "ok":
        st, tx = "warn", tx + " · Work history has gaps: fix them in CAQH too."
    add("caqh", "CAQH ProView profile", "Re-attested every 120 days; gap-free work history", "Most commercial & Medicaid payers", st, tx, "caqh")

    # 6 Malpractice face sheet
    coi = doc_of(p, "Malpractice COI")
    st, tx = _doc_state(coi, "Policy")
    if coi:
        missing = [x for x, v in (("carrier", coi.issuer), ("coverage limits", coi.details)) if not v]
        if missing and st == "ok":
            st = "warn"
        tx += (f" · {coi.issuer}" if coi.issuer else "") + (f" · limits {coi.details}" if coi.details else "")
        if missing:
            tx += f" · Add the {' and '.join(missing)} (edit the document)."
    add("malpractice", "Malpractice insurance face sheet", "Carrier, coverage limits, active dates", "All payers", st, tx, "documents")

    # 7 Work history
    if not p.work_history:
        st, tx = "todo", "Add the last 5 years of work history (month/year)."
    elif gaps:
        st = "bad"
        tx = f"{len(gaps)} unexplained gap{'s' if len(gaps) != 1 else ''} over 30 days: " + "; ".join(
            f"{g['start'][:7]} to {g['end'][:7]} ({g['days']} days)" for g in gaps[:3]) + ". Add the job or an explanation."
    else:
        st, tx = "ok", f"{len(p.work_history)} entries, no unexplained gaps in 5 years."
    add("work", "5-year work history", "Month/year format; gaps over 30 days need an explanation", "Primary source verification", st, tx, "history")

    # 8 Hospital privileges
    hp = doc_of(p, "Hospital privileges letter")
    if hp:
        st, tx = "ok", f"On file{(': ' + hp.issuer) if hp.issuer else ''}."
        if hp.expires_on:
            st, tx = _doc_state(hp, "Privileges letter")
    else:
        st, tx = "warn", "Upload the privileges letter, or the hospital coverage / admitting arrangement (alternative pathway)."
    add("privileges", "Hospital privileges letter", "Or approved alternative pathway documentation", "Facility credentialing", st, tx, "documents")

    # 9 State CDS
    state = (p.state or "").upper()
    cds = doc_of(p, "State CDS registration")
    if prescribes is False:
        st, tx = "na", "Provider does not prescribe controlled substances."
    elif not state:
        st, tx = "todo", "Enter the practice state to know if a state CDS registration is needed."
    elif state in CDS_STATES:
        st, tx = _doc_state(cds, f"{state} CDS registration")
        if not cds:
            st, tx = "bad", f"{state} requires its own CDS registration in addition to DEA: upload it."
    else:
        st, tx = ("ok", "On file.") if cds else ("na", f"{state} has no separate state CDS registration (confirm with the state board).")
    note = STATE_NOTES.get(state, {}).get("cds")
    if note and st not in ("ok", "na"):
        tx += " " + note
    add("cds", f"{state or 'State'} CDS license", "State controlled dangerous substance registration", "Controlled substance prescribing", st, tx, "documents")

    # 10 Disclosures
    ans = disc["answers"]
    unanswered = [k for k, _ in DISCLOSURES if ans.get(k, {}).get("answer") not in ("yes", "no")]
    yes = [k for k, _ in DISCLOSURES if ans.get(k, {}).get("answer") == "yes"]
    no_expl = [k for k in yes if not (ans[k].get("explanation") or "").strip()]
    if len(unanswered) == len(DISCLOSURES):
        st, tx = "todo", "Answer the disclosure questions with the provider."
    elif unanswered:
        st, tx = "todo", f"{len(unanswered)} question{'s' if len(unanswered) != 1 else ''} not answered yet."
    elif no_expl:
        st, tx = "bad", f"{len(no_expl)} 'yes' answer{'s need' if len(no_expl) != 1 else ' needs'} a written explanation."
    elif yes:
        st, tx = "warn", f"{len(yes)} 'yes' answer{'s' if len(yes) != 1 else ''} with explanation: payers will review."
        if "malpractice" in yes and not doc_of(p, "Malpractice claims history"):
            tx += " Upload the malpractice claims history (loss run)."
    else:
        st, tx = "ok", "All answered 'no': clean history."
    if disc.get("attested_on"):
        tx += f" · Confirmed by {disc.get('attested_by')}, {disc['attested_on']}"
    add("disclosures", "Clean disclosure history", "Malpractice claims (10 yrs), sanctions, disciplinary actions", "All payers", st, tx, "disclosures")
    return items


def file_summary(items: list[dict]) -> dict:
    count = {s: sum(1 for i in items if i["status"] == s) for s in ("ok", "warn", "bad", "todo", "na")}
    done = count["ok"] + count["na"]
    return {"done": done, "total": len(items), **count, "ready": count["bad"] == 0 and count["todo"] == 0}
