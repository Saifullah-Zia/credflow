"""Provider upload links: a private, expiring link for one provider, no account needed.

The provider can only see their first name, what the team asked for, and the status of their enrollments.
Answers are saved for a team member to review and apply; uploads go in as unverified documents.
Only a hash of the link is stored, so a database copy cannot be used to open links.
"""
import hashlib
import json
import secrets
import time
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import mailer
from ..db import get_db
from ..models import Provider, ProviderLink, Task, User
from ..payers import DOC_TYPES, STAGES
from ..security import client_ip, current_user
from ..services import audit, enr_name, get_setting, iso, log
from .providers import _provider, save_upload

router = APIRouter(prefix="/api", tags=["provider links"])

QUESTIONS = {  # what a provider can be asked to fill in; nothing is copied to the profile without review
    "contact": "Phone and email",
    "address": "Practice address",
    "caqh": "CAQH ID and when you last attested",
    "hospital": "Hospital affiliations",
    "other": "Anything else we should know",
}
MAX_DAYS = 30
UPLOADS_PER_HOUR = 30
_bad_tries: dict[str, list[float]] = {}


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def link_out(x: ProviderLink) -> dict:
    req = json.loads(x.request or "{}")
    now = datetime.now(timezone.utc)
    exp = x.expires_at if x.expires_at.tzinfo else x.expires_at.replace(tzinfo=timezone.utc)
    return {"id": x.id, "docs": req.get("docs", []), "questions": req.get("questions", []), "message": req.get("message", ""),
            "answers": req.get("answers"), "applied": req.get("applied", []), "expires_at": iso(x.expires_at), "created_by": x.created_by,
            "created_at": iso(x.created_at), "last_used_at": iso(x.last_used_at), "uploads": x.uploads, "answered_at": iso(x.answered_at),
            "revoked": bool(x.revoked_at), "active": not x.revoked_at and exp > now, "sent_to": x.sent_to}


# ---------- for the team ----------
class LinkIn(BaseModel):
    docs: list[str] = []
    questions: list[str] = []
    message: str = ""
    days: int = 14


@router.post("/providers/{pid}/links")
def create_link(pid: int, body: LinkIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    p = _provider(db, pid)
    docs = [d for d in body.docs if d in DOC_TYPES]
    qs = [q for q in body.questions if q in QUESTIONS]
    if not docs and not qs:
        raise HTTPException(400, "Pick at least one document or question")
    days = max(1, min(MAX_DAYS, body.days))
    token = secrets.token_urlsafe(32)
    x = ProviderLink(provider_id=p.id, token_hash=_hash(token), request=json.dumps({"docs": docs, "questions": qs, "message": body.message.strip()[:1000]}),
                     expires_at=datetime.now(timezone.utc) + timedelta(days=days), created_by=user.name)
    db.add(x)
    audit(db, user.name, f"Made an upload link for {p.name} ({days} days)", client_ip(request))
    log(db, user.name, f"Made an upload link for {p.name}", f"/providers/{p.id}?tab=documents")
    db.commit()
    return {**link_out(x), "token": token}  # the only time the token is shown


@router.get("/providers/{pid}/links")
def list_links(pid: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    rows = db.scalars(select(ProviderLink).where(ProviderLink.provider_id == pid).order_by(ProviderLink.id.desc())).all()
    return {"links": [link_out(x) for x in rows], "questions": QUESTIONS}


def _link(db: Session, lid: int) -> ProviderLink:
    x = db.get(ProviderLink, lid)
    if not x:
        raise HTTPException(404, "Link not found")
    return x


@router.post("/links/{lid}/revoke")
def revoke_link(lid: int, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    x = _link(db, lid)
    x.revoked_at = datetime.now(timezone.utc)
    audit(db, user.name, f"Turned off upload link {x.id} for {x.provider.name}", client_ip(request))
    db.commit()
    return link_out(x)


class SendIn(BaseModel):
    url: str


@router.post("/links/{lid}/email")
def email_link(lid: int, body: SendIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Email the link, only ever to the email address saved on the provider's profile."""
    x = _link(db, lid)
    p = x.provider
    if not p.email:
        raise HTTPException(400, "Add the provider's email to the profile first")
    if "/p/" not in body.url:
        raise HTTPException(400, "Not an upload link")
    req = json.loads(x.request)
    items = [*req.get("docs", []), *(QUESTIONS[q] for q in req.get("questions", []))]
    company = get_setting(db, "company_name")
    text = (f"Hello {p.name},\n\n{req.get('message') or 'Please send us the items below for your insurance enrollment.'}\n\n"
            + "".join(f"  - {i}\n" for i in items)
            + f"\nUse this private link (it works until {x.expires_at:%m/%d/%Y}):\n{body.url}\n\n"
              "Do not forward this link. If you did not expect it, call us.\n\nThank you,\n" + company)
    try:
        sent = mailer.send_email(p.email, "Documents needed for your insurance enrollment", text, company)
    except mailer.MailError as e:
        raise HTTPException(400, str(e))
    x.sent_to = ", ".join(sent)
    audit(db, user.name, f"Emailed the upload link to {p.name} ({x.sent_to})", client_ip(request))
    db.commit()
    return link_out(x)


class ApplyIn(BaseModel):
    field: str  # phone | email | practice_address | caqh_id


@router.post("/links/{lid}/apply")
def apply_answer(lid: int, body: ApplyIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """A team member copies one answer into the profile after checking it."""
    x = _link(db, lid)
    req = json.loads(x.request)
    ans = req.get("answers") or {}
    if body.field not in ("phone", "email", "practice_address", "caqh_id") or not ans.get(body.field):
        raise HTTPException(400, "Nothing to apply for that field")
    p = x.provider
    old = getattr(p, body.field)
    setattr(p, body.field, str(ans[body.field]).strip())
    req.setdefault("applied", []).append(body.field)
    x.request = json.dumps(req)
    audit(db, user.name, f"Applied provider's answer to {body.field} for {p.name} (was: {old or 'empty'})", client_ip(request))
    db.commit()
    return link_out(x)


# ---------- for the provider (no sign-in) ----------
def _public(db: Session, token: str, request: Request) -> ProviderLink:
    ip = client_ip(request)
    now = time.time()
    tries = [t for t in _bad_tries.get(ip, []) if now - t < 900]
    _bad_tries[ip] = tries
    if len(tries) >= 20:
        raise HTTPException(429, "Too many tries. Wait 15 minutes.")
    x = db.scalar(select(ProviderLink).where(ProviderLink.token_hash == _hash(token)))
    if not x:
        tries.append(now)
        raise HTTPException(404, "This link is not valid. Ask the credentialing team for a new one.")
    exp = x.expires_at if x.expires_at.tzinfo else x.expires_at.replace(tzinfo=timezone.utc)
    if x.revoked_at or exp < datetime.now(timezone.utc):
        raise HTTPException(410, "This link has expired. Ask the credentialing team for a new one.")
    if x.provider.archived_at:
        raise HTTPException(410, "This link is no longer active.")
    return x


@router.get("/public/links/{token}")
def public_view(token: str, request: Request, db: Session = Depends(get_db)):
    x = _public(db, token, request)
    p = x.provider
    req = json.loads(x.request)
    have = {d.doc_type for d in p.documents}
    first = p.name.replace("Dr. ", "").split()[0] if p.name else ""
    x.last_used_at = datetime.now(timezone.utc)
    db.commit()
    return {
        "first_name": first, "company": get_setting(db, "company_name"), "message": req.get("message", ""),
        "expires_at": iso(x.expires_at),
        "docs": [{"type": d, "received": d in have} for d in req.get("docs", [])],
        "questions": [{"key": q, "label": QUESTIONS[q]} for q in req.get("questions", [])],
        "answered": bool(x.answered_at),
        "enrollments": [{"payer": enr_name(e), "status": STAGES[e.stage]} for e in sorted(p.enrollments, key=lambda e: e.payer)],
    }


@router.post("/public/links/{token}/upload")
async def public_upload(token: str, request: Request, file: UploadFile = File(...), doc_type: str = Form(""), db: Session = Depends(get_db)):
    x = _public(db, token, request)
    req = json.loads(x.request)
    if doc_type not in req.get("docs", []) and doc_type != "Other":
        raise HTTPException(400, "Pick which document this is")
    recent = x.last_used_at and (datetime.now(timezone.utc) - (x.last_used_at if x.last_used_at.tzinfo else x.last_used_at.replace(tzinfo=timezone.utc))).total_seconds() < 3600
    if recent and x.uploads >= UPLOADS_PER_HOUR:
        raise HTTPException(429, "Too many uploads. Try again in an hour.")
    p = _provider(db, x.provider_id)
    d = save_upload(db, p, await file.read(), file.filename or "upload", doc_type, "Provider")
    x.uploads += 1
    x.last_used_at = datetime.now(timezone.utc)
    audit(db, f"Provider {p.name} (upload link)", f"Uploaded {d.filename} as {d.doc_type}", client_ip(request))
    log(db, p.name, f"Uploaded {d.doc_type} with the upload link. Check it before use.", f"/providers/{p.id}?tab=documents")
    db.commit()
    return {"ok": True, "type": d.doc_type, "filename": d.filename}


class AnswersIn(BaseModel):
    phone: str = ""
    email: str = ""
    practice_address: str = ""
    caqh_id: str = ""
    caqh_attested: str = ""
    hospital: str = ""
    other: str = ""


@router.post("/public/links/{token}/answers")
def public_answers(token: str, body: AnswersIn, request: Request, db: Session = Depends(get_db)):
    x = _public(db, token, request)
    p = x.provider
    req = json.loads(x.request)
    req["answers"] = {k: v.strip()[:1000] for k, v in body.model_dump().items() if v.strip()}
    req["applied"] = []
    x.request = json.dumps(req)
    x.answered_at = x.last_used_at = datetime.now(timezone.utc)
    owner = db.scalar(select(User).where(User.name == x.created_by, User.active.is_(True)))
    db.add(Task(title=f"Review answers from {p.name} (upload link)", link=f"/providers/{p.id}?tab=documents", provider_id=p.id,
                assignee_id=owner.id if owner else None, created_by="Upload link", source_key=f"link-answers:{x.id}:{int(time.time())}"))
    audit(db, f"Provider {p.name} (upload link)", "Sent answers", client_ip(request))
    log(db, p.name, "Sent answers with the upload link. Review them on the Documents tab.", f"/providers/{p.id}?tab=documents")
    db.commit()
    return {"ok": True}
