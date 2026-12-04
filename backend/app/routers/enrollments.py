import json
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from .. import access, ai, mailer, playbooks, portals
from ..db import get_db
from ..models import Activity, Document, Enrollment, FollowUp, Provider, User
from ..payers import BEFORE_SUBMIT, FOLLOWUP_AFTER_DAYS, MEDICAID_STATES, PANEL_CLOSED, PAYER_STATUS, REJECTED, SIGNED, WAITING_ON_PAYER, PAYER_INFO, PAYERS, PLAYBOOKS, RECRED_YEARS, STAGES, STATE_NOTES
from ..security import client_ip, current_user
from ..services import (enr_href, enr_name, application_form, audit, create_followup, days_left, days_pending, enr_out, event, followup_info,
                        followup_out, get_setting, iso, log, parse_date, pending_followup, set_setting)

router = APIRouter(prefix="/api", tags=["enrollments"])


def _enrollment(db: Session, pid: int, payer: int, state: str = "") -> Enrollment:
    e = db.scalar(select(Enrollment).where(Enrollment.provider_id == pid, Enrollment.payer == payer, Enrollment.state == (state or "").upper()[:2])
                  .options(selectinload(Enrollment.provider).selectinload(Provider.documents), selectinload(Enrollment.events),
                           selectinload(Enrollment.followups)))
    if not e:
        raise HTTPException(404, "Enrollment not found")
    return e


@router.get("/enrollments")
def matrix(db: Session = Depends(get_db), user: User = Depends(current_user)):
    providers = db.scalars(select(Provider).where(Provider.archived_at.is_(None)).options(selectinload(Provider.enrollments)).order_by(Provider.name)).all()
    used = sorted({e.payer for p in providers for e in p.enrollments})
    rows = []
    for p in providers:
        by: dict[int, list] = {}
        for e in sorted(p.enrollments, key=lambda e: e.state):
            by.setdefault(e.payer, []).append(enr_out(e))
        # cells: the practice-state enrollment (or the first one) per payer; more: every state for that payer
        rows.append({"id": p.id, "name": p.name, "specialty": p.specialty, "state": p.state,
                     "cells": [by[j][0] if j in by else None for j in used], "more": [by.get(j, []) for j in used]})
    return {"payers": used, "rows": rows}


def _state_note(db: Session, state: str, payer: int) -> dict | None:
    return playbooks.state_note(db, state, payer)


def _npi_check(p: Provider) -> dict:
    chk = json.loads(p.npi_check) if p.npi_check else None
    if not chk:
        return {"label": "NPI checked in NPPES", "status": "Not checked", "tone": "wait"}
    n = sum(1 for r in chk["rows"] if r["status"] in ("bad", "warn"))
    return {"label": "NPI checked in NPPES",
            "status": {"ok": "Matches", "warn": f"{n} difference{'s' if n != 1 else ''} to review", "bad": "Problem: see profile"}[chk["result"]],
            "tone": {"ok": "ok", "warn": "wait", "bad": "no"}[chk["result"]]}


def _checks(e: Enrollment) -> list[dict]:
    p = e.provider
    caqh = days_left(p.caqh_attest_due)
    lic = next((d for d in p.documents if d.doc_type == "State medical license"), None)
    return [
        _npi_check(p),
        {"label": "Group NPI & Tax ID", "status": ("On file" if p.group.npi and p.group.tin else "Group NPI or Tax ID missing") if p.group else "Solo: no group",
         "tone": ("ok" if p.group.npi and p.group.tin else "wait") if p.group else "no"},
        {"label": "State license on file", "status": ("Expires in %d days" % days_left(lic.expires_on)) if lic and lic.expires_on else ("On file" if lic else "Missing"),
         "tone": "ok" if lic and (not lic.expires_on or days_left(lic.expires_on) > 30) else "wait"},
        {"label": "CAQH profile attested", "status": "Unknown" if caqh is None else ("Due in %d days" % caqh if caqh <= 45 else "Current"),
         "tone": "no" if caqh is None else ("wait" if caqh <= 45 else "ok")},
        {"label": "Application data prepared", "status": "Done" if e.stage >= 1 else "Pending", "tone": "ok" if e.stage >= 1 else "no"},
        {"label": "Provider signature", "status": "Signed or not needed" if e.stage in (SIGNED, 3, 4, 5) else ("Waiting" if e.stage == 2 else "Not yet"),
         "tone": "ok" if e.stage in (SIGNED, 3, 4, 5) else ("wait" if e.stage == 2 else "no")},
        {"label": "Submitted to payer", "status": {5: "Approved", PANEL_CLOSED: "Panel closed", REJECTED: "Rejected"}.get(e.stage, f"Day {days_pending(e)}" + (f", {PAYER_STATUS[e.payer_status].lower()}" if e.payer_status else ""))
         if e.stage in (3, 4, 5, PANEL_CLOSED, REJECTED) else "Not yet",
         "tone": "ok" if e.stage in (3, 4, 5) else "no"},
    ]


@router.get("/enrollments/{pid}/{payer}")
def detail(pid: int, payer: int, state: str = "", db: Session = Depends(get_db), user: User = Depends(current_user)):
    e = _enrollment(db, pid, payer, state)
    p = e.provider
    st = e.state or p.state or ""
    fu = pending_followup(e)
    return {
        **enr_out(e),
        "provider": {"id": p.id, "name": p.name, "npi": p.npi, "state": p.state, "specialty": p.specialty},
        "playbook": playbooks.one(db, payer), "medicaid_state": MEDICAID_STATES.get(st) if payer == 1 else None,
        "state_note": _state_note(db, st, payer), "recred_years": RECRED_YEARS[payer], "enroll_state": st,
        "siblings": [{"payer": x.payer, "state": x.state, "name": enr_name(x), "href": enr_href(x)}
                     for x in sorted(p.enrollments, key=lambda x: (x.payer, x.state))],
        "links": portals.enrollment_links(payer, st), "apply_steps": portals.APPLY_STEPS.get(payer, []),
        "form": application_form(db, p, e.state) if e.stage >= 1 else None,
        "checks": _checks(e),
        "followup": followup_out(fu) if fu else None,
        "events": [{"text": ev.text, "who": ev.who, "at": iso(ev.at)} for ev in reversed(e.events)],
    }


def _add_months(d: date, n: int) -> date:
    m = d.month - 1 + n
    y, m = d.year + m // 12, m % 12 + 1
    return date(y, m, min(d.day, 28))


class ActionIn(BaseModel):
    action: str  # prefill | send_signature | no_signature | signature_received | submit | check | approve | deny | draft_followup | set_stage ...
    note: str = ""
    reference: str = ""          # submit: confirmation / tracking number from the payer
    no_reference: bool = False   # submit: the payer gave no number (the person confirms they submitted)
    payer_status: str | None = None  # check: received | in_review | info_requested | ""
    date: str | None = None
    payer_provider_id: str = ""
    stage: int | None = None


@router.post("/enrollments/{pid}/{payer}/action")
def action(pid: int, payer: int, body: ActionIn, request: Request, state: str = "", db: Session = Depends(get_db),
           user: User = Depends(current_user)):
    e = _enrollment(db, pid, payer, state)
    p, y = e.provider, enr_name(e)
    link = enr_href(e)
    msg = ""
    a = body.action
    try:
        if a == "prefill":
            e.stage = 1
            event(db, e, f"Application data for {y} prepared from the master profile", user.name)
            log(db, user.name, f"Prepared {y} application data for {p.name}", link)
            msg = "Application data is ready below. Copy it into the payer's form or portal."
        elif a == "send_signature":
            if e.stage != 1:
                raise HTTPException(400, "Prepare the application data first")
            e.stage, e.signature_sent_on = 2, parse_date(body.date) or date.today()
            event(db, e, "Marked as sent to the provider for signature (sent outside the app)", user.name)
            log(db, user.name, f"Marked {y} application as sent to {p.name} for signature", link)
            msg = "Saved: waiting for the provider's signature"
        elif a == "no_signature":
            if e.stage != 1:
                raise HTTPException(400, "Prepare the application data first")
            e.stage = SIGNED
            event(db, e, "No provider signature needed for this application" + (f". {body.note.strip()}" if body.note.strip() else ""), user.name)
            msg = "Ready to submit"
        elif a == "signature_received":
            if e.stage != 2:
                raise HTTPException(400, "This application is not waiting for a signature")
            e.stage, e.signature_received_on = SIGNED, parse_date(body.date) or date.today()
            event(db, e, "Provider signature received" + (f" on {parse_date(body.date)}" if parse_date(body.date) else "") + (f". {body.note.strip()}" if body.note.strip() else ""), user.name)
            log(db, user.name, f"{p.name} signed the {y} application", link)
            msg = "Signature saved. Ready to submit."
        elif a == "submit":
            if e.stage not in BEFORE_SUBMIT or e.stage == 0:
                raise HTTPException(400, "Prepare the application data first")
            if e.stage in (1, 2):
                raise HTTPException(400, "Record the provider's signature first, or mark that no signature is needed")
            ref = body.reference.strip()
            if not ref and not body.no_reference:
                raise HTTPException(400, "Enter the confirmation or tracking number from the payer, or tick that the payer gave none")
            e.stage, e.denied, e.payer_status, e.submission_ref = 3, False, "", ref[:120]
            e.submitted_on = parse_date(body.date) or date.today()
            event(db, e, f"Submitted to {y} (outside the app). " + (f"Reference {ref}" if ref else "The payer gave no reference number") + (f". {body.note.strip()}" if body.note.strip() else ""), user.name)
            log(db, user.name, f"Submitted {p.name} to {y}", link)
            msg = f"Submitted to {y}"
        elif a == "check":
            if e.stage not in (3, 4):
                raise HTTPException(400, "Only submitted applications can be checked")
            e.last_checked = date.today()
            if body.payer_status is not None:
                if body.payer_status not in PAYER_STATUS:
                    raise HTTPException(400, "Unknown payer answer")
                e.payer_status = body.payer_status
            said = PAYER_STATUS[e.payer_status]
            event(db, e, f"Status check (day {days_pending(e)}): {said}" + (f". {body.note.strip()}" if body.note.strip() else ""), user.name)
            msg = "Status check recorded"
            if days_pending(e) >= FOLLOWUP_AFTER_DAYS and not pending_followup(e):
                e.stage = 4
                create_followup(db, e, user)
                msg = f"No decision after {FOLLOWUP_AFTER_DAYS} days: a follow-up email was drafted for approval"
            log(db, user.name, f"Checked {y} status for {p.name}", link)
        elif a == "draft_followup":
            if e.stage not in (3, 4):
                raise HTTPException(400, "Follow-ups are for submitted applications")
            if pending_followup(e):
                raise HTTPException(400, "A follow-up draft is already waiting for approval")
            e.stage = 4
            create_followup(db, e, user)
            log(db, "AI", f"Drafted follow-up to {y} for {p.name}", "/followups")
            msg = "Follow-up email drafted"
        elif a == "approve":
            if not body.payer_provider_id.strip() and not body.note.strip():
                raise HTTPException(400, "Enter the payer provider ID, or say how the approval was confirmed (letter, email, portal)")
            e.stage, e.denied, e.payer_status = 5, False, ""
            e.payer_provider_id = body.payer_provider_id.strip()
            e.effective_on = parse_date(body.date) or date.today()
            try:
                e.recred_due = e.effective_on.replace(year=e.effective_on.year + RECRED_YEARS[e.payer])
            except ValueError:  # 29 Feb
                e.recred_due = e.effective_on.replace(year=e.effective_on.year + RECRED_YEARS[e.payer], day=28)
            for f in e.followups:
                if f.status == "pending":
                    f.status, f.decided_by, f.decided_at = "discarded", user.name, datetime.now(timezone.utc)
            event(db, e, f"Approved: payer provider ID {e.payer_provider_id or 'not given'}, effective {e.effective_on}; re-credentialing due {e.recred_due}"
                  + (f". Confirmed by: {body.note.strip()}" if body.note.strip() else ""), user.name)
            log(db, user.name, f"Marked {p.name} approved with {y}", link)
            msg = "Approved and added to the roster"
        elif a == "set_recred":
            e.recred_due = parse_date(body.date)
            event(db, e, f"Re-credentialing due date set to {e.recred_due or 'none'}", user.name)
            msg = "Re-credentialing date saved"
        elif a == "deny":
            if not body.note.strip():
                raise HTTPException(400, "Write the reason the payer gave")
            e.stage, e.denied, e.payer_status = REJECTED, True, ""
            for f in e.followups:
                if f.status == "pending":
                    f.status, f.decided_by, f.decided_at = "discarded", user.name, datetime.now(timezone.utc)
            event(db, e, f"Denied by {y}" + (f": {body.note}" if body.note else ""), user.name)
            log(db, user.name, f"Recorded denial from {y} for {p.name}", link)
            msg = "Rejection recorded"
        elif a == "panel_closed" or (a == "set_stage" and body.stage == PANEL_CLOSED):
            e.stage = PANEL_CLOSED
            e.retry_on = parse_date(body.date) or _add_months(date.today(), 6)
            for f in e.followups:
                if f.status == "pending":
                    f.status, f.decided_by, f.decided_at = "discarded", user.name, datetime.now(timezone.utc)
            event(db, e, f"{y} panel is closed" + (f". {body.note.strip()}" if body.note.strip() else "") + f". Ask again on {e.retry_on}.", user.name)
            log(db, user.name, f"{y} panel closed for {p.name}", link)
            msg = f"Saved as panel closed. It will show on the dashboard near {e.retry_on}."
        elif a == "reopen":
            if e.stage not in (PANEL_CLOSED, REJECTED):
                raise HTTPException(400, "Only closed or rejected applications can start over")
            was = e.stage
            e.stage, e.retry_on, e.payer_status, e.submission_ref, e.submitted_on, e.last_checked = 0, None, "", "", None, None
            event(db, e, f"{y} panel is open again. Starting a new application." if was == PANEL_CLOSED else "Starting a new application after the rejection.", user.name)
            log(db, user.name, f"New {y} application started for {p.name}", link)
            msg = "Back to Not started. Pre-fill the application when you are ready."
        elif a == "set_retry":
            e.retry_on = parse_date(body.date)
            event(db, e, f"Ask again date set to {e.retry_on or 'none'}", user.name)
            msg = "Date saved"
        elif a == "set_stage":
            if body.stage is None or not 0 <= body.stage < len(STAGES):
                raise HTTPException(400, "Choose a valid stage")
            e.retry_on = None
            e.stage = body.stage
            if body.stage in (3, 4, 5) and not e.submitted_on:
                e.submitted_on = date.today()
            event(db, e, f"Stage changed by hand to {STAGES[body.stage]}", user.name)
            audit(db, user.name, f"Changed {p.name} / {y} stage to {STAGES[body.stage]}", client_ip(request))
            msg = f"Stage set to {STAGES[body.stage]}"
        else:
            raise HTTPException(400, "Unknown action")
    except ai.AIError as err:
        db.rollback()
        raise HTTPException(502, str(err))
    db.commit()
    return {"message": msg}


def _pdf_text(s: str) -> str:
    """fpdf core fonts only take Latin-1."""
    s = (s or "").replace("’", "'").replace("‘", "'").replace("“", '"').replace("”", '"').replace("→", "->").replace("·", "|")
    return s.encode("latin-1", "replace").decode("latin-1")


def _package_pdf(p: Provider, e: Enrollment, form: list[dict], files: list[str], made_by: str) -> bytes:
    from fpdf import FPDF
    pdf = FPDF(format="Letter")
    pdf.set_auto_page_break(True, margin=15)
    pdf.add_page()
    pdf.set_font("Helvetica", "B", 15)
    pdf.cell(0, 9, _pdf_text(f"Application data: {p.name}"), new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 10)
    pdf.cell(0, 6, _pdf_text(f"Payer: {enr_name(e)}    Stage: {STAGES[e.stage]}    Prepared {date.today():%m/%d/%Y} by {made_by}"), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(3)
    missing = [f["label"] for f in form if not f["value"]]
    if missing:
        pdf.set_text_color(185, 28, 28)
        pdf.set_font("Helvetica", "B", 11)
        pdf.cell(0, 7, "Missing before you submit", new_x="LMARGIN", new_y="NEXT")
        pdf.set_font("Helvetica", "", 10)
        for m in missing:
            pdf.cell(0, 6, _pdf_text(f"  [ ]  {m}"), new_x="LMARGIN", new_y="NEXT")
        pdf.set_text_color(0, 0, 0)
        pdf.ln(3)
    pdf.set_font("Helvetica", "B", 11)
    pdf.cell(0, 7, "Values to copy into the application", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 10)
    with pdf.table(col_widths=(55, 75, 60), text_align="LEFT", line_height=6) as t:
        head = t.row()
        for h in ("Item", "Value", "Where it came from"):
            head.cell(h)
        for f in form:
            r = t.row()
            r.cell(_pdf_text(f["label"]))
            r.cell(_pdf_text(f["value"] or "Not added"))
            r.cell(_pdf_text(f["source"]))
    pdf.ln(4)
    pdf.set_font("Helvetica", "B", 11)
    pdf.cell(0, 7, "Documents in this package", new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 10)
    for name in files or ["No stored files"]:
        pdf.cell(0, 6, _pdf_text(f"  {name}"), new_x="LMARGIN", new_y="NEXT")
    pdf.ln(4)
    pdf.set_font("Helvetica", "I", 9)
    pdf.multi_cell(0, 5, "Check every value against the source document before you submit. This package contains private information: "
                         "keep it on work computers only and delete it after the application is submitted.")
    return bytes(pdf.output())


@router.get("/enrollments/{pid}/{payer}/package")
def package(pid: int, payer: int, request: Request, state: str = "", db: Session = Depends(get_db), user: User = Depends(current_user)):
    """A ZIP with the application data as PDF and the provider's current documents, ready to attach or upload."""
    import io
    import re
    import zipfile
    from pathlib import Path
    from fastapi.responses import Response
    from ..config import settings
    from ..security import decrypt_bytes

    e = _enrollment(db, pid, payer, state)
    p = e.provider
    form = application_form(db, p, e.state)
    buf = io.BytesIO()
    names: list[str] = []
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        used: set[str] = set()
        for d in p.documents:
            if not d.stored_name:
                continue
            path = Path(settings.storage_dir) / d.stored_name
            if not path.exists():
                continue
            base = re.sub(r"[^\w.\- ]", "_", f"{d.doc_type} - {d.filename}" if d.filename else d.doc_type)[:120]
            name, n = base, 2
            while name in used:
                stem, dot, ext = base.rpartition(".")
                name = f"{stem} ({n}).{ext}" if dot else f"{base} ({n})"
                n += 1
            used.add(name)
            z.writestr("documents/" + name, decrypt_bytes(path.read_bytes()))
            names.append(name)
        z.writestr("Application data.pdf", _package_pdf(p, e, form, names, user.name))
    safe = re.sub(r"[^\w\- ]", "", f"{p.name} {enr_name(e)}").strip().replace(" ", "_")[:80]
    event(db, e, f"Downloaded the application package ({len(names)} documents)", user.name)
    audit(db, user.name, f"Downloaded application package for {p.name}, {enr_name(e)} ({len(names)} documents)", client_ip(request))
    db.commit()
    return Response(buf.getvalue(), media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{safe}_package.zip"'})


@router.post("/enrollments/prefill-all")
def prefill_all(provider_id: int | None = None, db: Session = Depends(get_db), user: User = Depends(current_user)):
    stmt = (select(Enrollment).join(Provider).options(selectinload(Enrollment.provider))
            .where(Enrollment.stage == 0, Provider.archived_at.is_(None)))
    if provider_id:
        stmt = stmt.where(Enrollment.provider_id == provider_id)
    rows = db.scalars(stmt).all()
    for e in rows:
        e.stage = 1
        event(db, e, f"Application data for {PAYERS[e.payer]} prepared from the master profile", user.name)
    if rows:
        log(db, user.name, f"Prepared application data for {len(rows)} enrollments")
    db.commit()
    return {"count": len(rows)}


# ============ Follow-ups ============

def _followup(db: Session, fid: int) -> FollowUp:
    f = db.get(FollowUp, fid)
    if not f:
        raise HTTPException(404, "Follow-up not found")
    return f


@router.get("/followups")
def list_followups(db: Session = Depends(get_db), user: User = Depends(current_user)):
    rows = db.scalars(select(FollowUp).join(Enrollment).join(Provider).where(Provider.archived_at.is_(None))
                      .options(selectinload(FollowUp.enrollment).selectinload(Enrollment.provider))
                      .order_by(FollowUp.created_at.desc())).all()
    return [followup_out(f) for f in rows]


class TextIn(BaseModel):
    text: str


@router.patch("/followups/{fid}")
def edit_followup(fid: int, body: TextIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    f = _followup(db, fid)
    if f.status != "pending":
        raise HTTPException(400, "This follow-up is already closed")
    f.text = body.text
    db.commit()
    return followup_out(f)


def _send(db: Session, f: FollowUp, user: User, ip: str, emailed_to: list[str] | None = None) -> None:
    """emailed_to set: the email really went out. Not set: approved only, a person still has to send it."""
    f.status = "sent" if emailed_to else "approved_manual"
    f.decided_by, f.decided_at, f.last_error = user.name, datetime.now(timezone.utc), ""
    f.sent_to = ", ".join(emailed_to or [])
    e = f.enrollment
    if e.stage == 4:
        e.stage = 3
    y, link = enr_name(e), enr_href(e)
    if emailed_to:
        to = ", ".join(emailed_to)
        event(db, e, f"Follow-up email sent to {to} by {user.name}", user.name)
        log(db, user.name, f"Emailed follow-up to {y} ({to}) for {e.provider.name}", link)
        audit(db, user.name, f"Sent email to {y} ({to}) for {e.provider.name}", ip)
    else:
        event(db, e, f"Follow-up approved by {user.name}. Not sent yet: send it by hand, then mark it as sent.", user.name)
        log(db, user.name, f"Approved follow-up to {y} for {e.provider.name} (to send by hand)", link)
        audit(db, user.name, f"Approved outgoing email to {y} for {e.provider.name}", ip)


def _email_followup(db: Session, f: FollowUp, to: str) -> list[str]:
    """Send the draft by email and remember the address as this payer's follow-up contact."""
    e = f.enrollment
    subject, body = mailer.split_subject(f.text, f"Credentialing status: {e.provider.name} (NPI {e.provider.npi})")
    try:
        rcpts = mailer.send_email(to, subject, body, get_setting(db, "company_name"))
    except mailer.MailError as err:
        f.last_error = f"Not sent to {to}: {err}"
        db.commit()
        raise HTTPException(502, str(err))
    set_setting(db, f"payer_email_{e.payer}", ", ".join(rcpts))
    return rcpts


class SendIn(BaseModel):
    to: str | None = None  # set: send by email; empty: only mark as approved (copy & paste)


@router.post("/followups/{fid}/send")
def send_followup(fid: int, request: Request, body: SendIn | None = None, db: Session = Depends(get_db), user: User = Depends(current_user)):
    f = _followup(db, fid)
    if f.status != "pending":
        raise HTTPException(400, "This follow-up is already closed")
    rcpts = _email_followup(db, f, body.to) if body and body.to is not None else None
    _send(db, f, user, client_ip(request), rcpts)
    db.commit()
    return followup_out(f)


@router.post("/followups/send-all")
def send_all(request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Email every pending draft whose payer has a saved address (or approve them all when email is not set up)."""
    rows = db.scalars(select(FollowUp).join(Enrollment).join(Provider).where(FollowUp.status == "pending", Provider.archived_at.is_(None))).all()
    sent, skipped, failed = 0, 0, []
    for f in rows:
        rcpts = None
        if mailer.email_live():
            to = get_setting(db, f"payer_email_{f.enrollment.payer}")
            if not to:
                skipped += 1
                continue
            try:
                rcpts = _email_followup(db, f, to)
            except HTTPException as err:
                failed.append(f"{PAYERS[f.enrollment.payer]}: {err.detail}")
                continue
        _send(db, f, user, client_ip(request), rcpts)
        db.commit()
        sent += 1
    return {"count": sent, "skipped": skipped, "failed": failed}


@router.post("/followups/{fid}/sent-manually")
def sent_manually(fid: int, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """The person confirms they sent an approved follow-up themselves (outside the app)."""
    f = _followup(db, fid)
    if f.status != "approved_manual":
        raise HTTPException(400, "Only approved follow-ups waiting to be sent by hand can be marked as sent")
    f.status, f.decided_by, f.decided_at = "sent_manual", user.name, datetime.now(timezone.utc)
    e = f.enrollment
    event(db, e, f"Follow-up sent by hand by {user.name}", user.name)
    audit(db, user.name, f"Marked follow-up to {PAYERS[e.payer]} for {e.provider.name} as sent by hand", client_ip(request))
    db.commit()
    return followup_out(f)


@router.post("/followups/{fid}/discard")
def discard_followup(fid: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    f = _followup(db, fid)
    if f.status in ("sent", "sent_manual"):
        raise HTTPException(400, "This follow-up was already sent")
    f.status, f.decided_by, f.decided_at = "discarded", user.name, datetime.now(timezone.utc)
    db.commit()
    return followup_out(f)


@router.post("/followups/{fid}/firmer")
def firmer_followup(fid: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    f = _followup(db, fid)
    e = f.enrollment
    info = followup_info(db, e.provider, e, user.name)
    try:
        f.text, f.drafted_by = ai.draft_followup(db, get_setting(db, "ai_model"), info, firmer=True, current=f.text)
    except ai.AIError as err:
        raise HTTPException(502, str(err))
    db.commit()
    return followup_out(f)


# ============ Dashboard ============

@router.get("/dashboard")
def dashboard(db: Session = Depends(get_db), user: User = Depends(current_user)):
    providers = db.scalars(select(Provider).where(Provider.archived_at.is_(None)).options(selectinload(Provider.enrollments).selectinload(Enrollment.followups),
                                                    selectinload(Provider.documents))).all()
    pbs = playbooks.current(db)
    counts = [0] * len(STAGES)
    by_type = {"Government": [0] * len(STAGES), "Commercial": [0] * len(STAGES)}
    queue = []
    today = date.today()
    for p in providers:
        caqh = days_left(p.caqh_attest_due)
        if caqh is not None and caqh <= 30:
            queue.append({"kind": "caqh", "label": "CAQH", "text": f"{p.name}: CAQH re-attestation due in {caqh} days", "href": f"/providers/{p.id}?tab=caqh", "sort": caqh, "key": f"caqh:{p.id}:{p.caqh_attest_due}", "pid": p.id})
        for e in p.enrollments:
            counts[e.stage] += 1
            by_type[PLAYBOOKS[e.payer]["type"]][e.stage] += 1
            y = enr_name(e)
            if e.stage == 2:
                queue.append({"kind": "signature", "label": "Signature", "text": f"{p.name}: {y} application needs provider signature", "href": enr_href(e), "sort": 0, "key": f"signature:{e.id}", "pid": p.id})
            if e.stage == SIGNED:
                queue.append({"kind": "submit", "label": "Submit", "text": f"{p.name}: {y} application is signed. Submit it to the payer.", "href": enr_href(e), "sort": 0, "key": f"submit:{e.id}", "pid": p.id})
            if e.stage in WAITING_ON_PAYER and e.payer_status == "info_requested":
                queue.append({"kind": "info", "label": "Payer asks", "text": f"{p.name}: {y} asked for more information. Send it and record the check.", "href": enr_href(e), "sort": -1, "key": f"info:{e.id}:{e.last_checked}", "pid": p.id})
            fu = pending_followup(e)
            for g in e.followups:
                if g.status == "approved_manual":
                    queue.append({"kind": "followup", "label": "Send by hand", "text": f"Follow-up to {y} for {p.name} is approved. Send it, then mark it as sent.", "href": "/followups", "sort": 1, "key": f"sendhand:{g.id}", "pid": p.id})
            if fu:
                queue.append({"kind": "followup", "label": "Approve email", "text": f"Follow-up to {y} for {p.name} is waiting for approval", "href": "/followups", "sort": 1, "key": f"approve:{fu.id}", "pid": p.id})
            if e.stage == 3:
                last = e.last_checked or e.submitted_on
                every = pbs[e.payer]["followup_days"]
                if last and (today - last).days >= every:
                    queue.append({"kind": "check", "label": "Status check", "text": f"{p.name}: check {y} status (last checked {(today - last).days} days ago)", "href": enr_href(e), "sort": 5, "key": f"check:{e.id}:{last}", "pid": p.id})
            if e.stage == PANEL_CLOSED and e.retry_on and (e.retry_on - today).days <= 14:
                queue.append({"kind": "retry", "label": "Panel closed", "text": f"{p.name}: ask {y} if the panel is open again (" + ("due today" if e.retry_on <= today else f"on {e.retry_on}") + ")",
                              "href": enr_href(e), "sort": 6, "key": f"retry:{e.id}:{e.retry_on}", "pid": p.id})
            rd = days_left(e.recred_due) if e.stage == 5 else None
            if rd is not None and rd <= 120:
                queue.append({"kind": "recred", "label": "Re-credential", "text": f"{p.name}: {y} re-credentialing " + (f"overdue by {-rd} days" if rd < 0 else f"due in {rd} days"), "href": enr_href(e), "sort": rd, "key": f"recred:{e.id}:{e.recred_due}", "pid": p.id})
        for d in p.documents:
            dl = days_left(d.expires_on)
            if dl is not None and dl <= 45:
                queue.append({"kind": "expiring", "label": "Expired" if dl < 0 else "Expiring", "text": f"{p.name}: {d.doc_type} " + (f"expired {-dl} days ago" if dl < 0 else f"expires in {dl} days"), "href": "/expirables", "sort": dl, "key": f"doc:{d.id}:{d.expires_on}", "pid": p.id})
    order = {"info": -2, "submit": -1, "signature": 0, "followup": 1, "expiring": 2, "caqh": 3, "recred": 4, "check": 5, "retry": 6}
    queue.sort(key=lambda q: (order[q["kind"]], q["sort"]))
    activity = [a for a in db.scalars(select(Activity).order_by(Activity.id.desc()).limit(200)) if access.link_visible(db, a.link)][:10]
    raw = get_setting(db, "last_daily_summary")
    # Team workload: open and late tasks per person, finished in the last 7 days
    from ..models import Task
    from .. import jobs
    week_ago = datetime.now(timezone.utc) - timedelta(days=7)
    work = {}
    for u in db.scalars(select(User).where(User.active.is_(True), User.role != "viewer")).all():
        work[u.id] = {"id": u.id, "name": u.name, "open": 0, "late": 0, "done_week": 0}
    for t in db.scalars(select(Task)).all():
        w = work.get(t.assignee_id)
        if not w:
            continue
        if t.status == "open":
            w["open"] += 1
            if t.due_on and t.due_on < today:
                w["late"] += 1
        elif t.done_at and (t.done_at if t.done_at.tzinfo else t.done_at.replace(tzinfo=timezone.utc)) >= week_ago:
            w["done_week"] += 1
    slow = sorted(({"provider": p.name, "payer": enr_name(e), "days": days_pending(e), "href": enr_href(e)}
                   for p in providers for e in p.enrollments if e.stage in (3, 4) and days_pending(e) >= 60), key=lambda x: -x["days"])
    return {
        "daily": json.loads(raw) if raw else None,
        "job_failures": jobs.failures(),
        "workload": sorted(work.values(), key=lambda w: (-w["late"], -w["open"], w["name"])),
        "slow": slow[:20], "slow_count": len(slow),
        "counts": counts, "total": sum(counts), "by_type": by_type, "queue": queue,
        "activity": [{"at": iso(a.at), "who": a.who, "what": a.what, "link": a.link} for a in activity],
    }


@router.get("/recredentialing")
def recredentialing(within: int = 180, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Approved enrollments whose re-credentialing / revalidation is due within `within` days."""
    limit = date.today() + timedelta(days=within)
    rows = db.scalars(select(Enrollment).join(Provider).options(selectinload(Enrollment.provider))
                      .where(Provider.archived_at.is_(None), Enrollment.stage == 5, Enrollment.recred_due.is_not(None), Enrollment.recred_due <= limit)
                      .order_by(Enrollment.recred_due)).all()
    return [{**enr_out(e), "provider_name": e.provider.name} for e in rows]
