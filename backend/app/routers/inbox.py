"""Inbox page: payer emails matched to enrollments. Nothing changes until a person clicks Apply."""
import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from .. import inbox as mailbox
from ..db import get_db
from ..models import Enrollment, InboundEmail, Provider, User
from ..security import admin_user, client_ip, current_user
from ..services import audit, enr_href, enr_name, event, get_setting, iso
from .enrollments import ActionIn, action

router = APIRouter(prefix="/api", tags=["inbox"])
KIND_LABEL = {"approval": "Approval", "rejection": "Rejection", "panel_closed": "Panel closed", "info_request": "Asks for information",
              "received": "Application received", "other": "Other"}


def mail_out(m: InboundEmail) -> dict:
    e = m.enrollment
    return {"id": m.id, "from": m.from_addr, "subject": m.subject, "received_at": iso(m.received_at), "body": m.body,
            "kind": m.kind, "kind_label": KIND_LABEL.get(m.kind, m.kind), "extracted": json.loads(m.extracted or "{}"),
            "confidence": m.confidence, "match_note": m.match_note, "status": m.status, "decided_by": m.decided_by,
            "decided_at": iso(m.decided_at), "provider_id": m.provider_id, "provider_name": m.provider.name if m.provider else "",
            "enrollment_id": m.enrollment_id, "enrollment": {"name": enr_name(e), "href": enr_href(e), "stage": e.stage} if e else None,
            "options": [{"id": x.id, "name": enr_name(x)} for x in sorted(m.provider.enrollments, key=lambda x: (x.payer, x.state))] if m.provider else []}


@router.get("/inbox")
def list_inbox(status: str = "new", db: Session = Depends(get_db), user: User = Depends(current_user)):
    q = (select(InboundEmail).options(selectinload(InboundEmail.provider).selectinload(Provider.enrollments), selectinload(InboundEmail.enrollment))
         .where(InboundEmail.status == status if status in ("new", "applied", "dismissed") else InboundEmail.status != "ignored")
         .order_by(InboundEmail.received_at.desc().nulls_last(), InboundEmail.id.desc()).limit(200))
    return {"emails": [mail_out(m) for m in db.scalars(q)], "enabled": mailbox.enabled(db),
            "last_sync": get_setting(db, "inbox_last_sync") or None}


@router.post("/inbox/sync")
def sync_inbox(request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    if get_setting(db, "inbox_enabled") != "true":
        raise HTTPException(400, "Reading the inbox is off. An admin can turn it on in Settings.")
    try:
        r = mailbox.sync(db, user.name)
    except mailbox.InboxError as e:
        raise HTTPException(400, str(e))
    audit(db, user.name, f"Checked the inbox: {r['checked']} new emails, {r['kept']} about our providers", client_ip(request))
    db.commit()
    return r


def _mail(db: Session, mid: int) -> InboundEmail:
    m = db.get(InboundEmail, mid)
    if not m or m.status == "ignored":
        raise HTTPException(404, "Email not found")
    return m


class MatchIn(BaseModel):
    enrollment_id: int | None


@router.post("/inbox/{mid}/match")
def set_match(mid: int, body: MatchIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """A person picks the right enrollment when the app was not sure."""
    m = _mail(db, mid)
    if body.enrollment_id is not None:
        e = db.get(Enrollment, body.enrollment_id)
        if not e or e.provider_id != m.provider_id:
            raise HTTPException(400, "Pick one of this provider's enrollments")
    m.enrollment_id, m.confidence, m.match_note = body.enrollment_id, "high", f"Matched by {user.name}"
    db.commit()
    return mail_out(db.get(InboundEmail, mid))


class ApplyIn(BaseModel):
    kind: str
    payer_provider_id: str = ""
    date: str = ""
    note: str = ""


@router.post("/inbox/{mid}/apply")
def apply_mail(mid: int, body: ApplyIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    m = _mail(db, mid)
    if m.status != "new":
        raise HTTPException(400, "This email was already handled")
    e = m.enrollment
    if not e:
        raise HTTPException(400, "Pick the enrollment this email is about first")
    said = f'Payer email "{m.subject}" ({m.from_addr})'
    acts = {
        "received": ActionIn(action="check", payer_status="received", note=f"{said}. {body.note}".strip()),
        "info_request": ActionIn(action="check", payer_status="info_requested", note=f"{said}. {body.note}".strip()),
        "approval": ActionIn(action="approve", payer_provider_id=body.payer_provider_id, date=body.date or None, note=f"{said}. {body.note}".strip()),
        "rejection": ActionIn(action="deny", note=f"{body.note or 'See payer email'}. {said}"),
        "panel_closed": ActionIn(action="panel_closed", note=f"{said}. {body.note}".strip()),
    }
    if body.kind not in acts:
        raise HTTPException(400, "Choose what to record")
    if body.kind in ("received", "info_request") and e.stage not in (3, 4):
        raise HTTPException(400, "Status answers can only be recorded on submitted applications. Mark it submitted first.")
    r = action(e.provider_id, e.payer, acts[body.kind], request, e.state, db, user)
    m = db.get(InboundEmail, mid)
    m.status, m.decided_by, m.decided_at = "applied", user.name, datetime.now(timezone.utc)
    db.commit()
    return {"message": r["message"], "email": mail_out(m)}


@router.post("/inbox/{mid}/dismiss")
def dismiss_mail(mid: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    m = _mail(db, mid)
    m.status, m.decided_by, m.decided_at = "dismissed", user.name, datetime.now(timezone.utc)
    if m.enrollment:
        event(db, m.enrollment, f'Payer email "{m.subject}" reviewed, no change needed', user.name)
    db.commit()
    return mail_out(m)


@router.get("/enrollment-emails/{eid}")
def enrollment_emails(eid: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    rows = db.scalars(select(InboundEmail).where(InboundEmail.enrollment_id == eid).order_by(InboundEmail.received_at.desc())).all()
    return [{"id": m.id, "subject": m.subject, "from": m.from_addr, "received_at": iso(m.received_at), "kind_label": KIND_LABEL.get(m.kind, m.kind),
             "status": m.status, "body": m.body} for m in rows]
