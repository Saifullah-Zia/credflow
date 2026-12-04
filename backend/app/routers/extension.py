"""API for the CredFlow Chrome extension.

Sign-in: the employee signs in inside the extension with their CredFlow email, password and two-factor code. They get a
short session token (default 8 hours at most, ends after 30 idle minutes, both set by an admin). Only a hash of the
token is stored; it can be ended from the extension (Sign out) or from CredFlow Settings.

What the extension can read: providers this person may see (provider-level access applies), and the catalog of form
values in ext_fields.py. It never receives SSN, date of birth or banking details. The Tax ID needs an explicit reveal.
What it can write: field mapping suggestions (never provider values) and activity entries for the audit log.
Filling, undo and every page interaction happen in the browser; nothing is submitted by the extension.

The old personal keys (cfx_...) from the first prototype keep working read-only until LEGACY_UNTIL, then stop.
"""
import hashlib
import json
import secrets
from datetime import date, datetime, timedelta, timezone
from urllib.parse import urlparse

import pyotp
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from .. import access, ext_fields
from ..db import get_db
from ..models import ExtensionToken, ExtSession, FieldMapping, Group, Portal, Provider, User
from ..payers import STAGES
from ..security import check_password, client_ip, current_user, decrypt_str, manager_user
from ..services import audit, enr_name, get_setting, iso, set_setting
from . import auth as web_auth
from .providers import _provider

router = APIRouter(prefix="/api", tags=["extension"])
LEGACY_DAYS = 14  # old cfx_ keys work this long after the upgrade, read-only, then stop


def _hash(t: str) -> str:
    return hashlib.sha256(t.encode()).hexdigest()


def _aware(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _limits(db: Session) -> tuple[int, int]:
    try:
        hours = max(1, min(12, int(get_setting(db, "ext_session_hours"))))
        idle = max(5, min(120, int(get_setting(db, "ext_idle_minutes"))))
    except ValueError:
        hours, idle = 8, 30
    return hours, idle


def _user_out(db: Session, u: User) -> dict:
    return {"id": u.id, "name": u.name, "email": u.email, "role": u.role, "role_label": access.ROLE_LABELS.get(u.role, u.role),
            "can_fill": u.role != "viewer", "can_approve_mappings": u.role in ("admin", "manager"),
            "can_reveal_tin": u.role in get_setting(db, "ext_tin_roles").split(","), "restricted": access.restricted(db, u)}


# ---------- sign-in ----------
class ExtLoginIn(BaseModel):
    email: str
    password: str
    code: str = ""
    device: str = Field(default="", max_length=200)


@router.post("/ext/auth/login")
def ext_login(body: ExtLoginIn, request: Request, db: Session = Depends(get_db)):
    ip = client_ip(request)
    if web_auth._ip_blocked(ip):
        raise HTTPException(429, f"Too many failed sign-ins from this computer. Wait {web_auth.LOCK_MINUTES} minutes.")
    u = db.scalar(select(User).where(func.lower(User.email) == body.email.strip().lower()))
    if u and web_auth._locked(u):
        raise HTTPException(429, f"This account is locked after too many wrong tries. Try again in {web_auth._locked(u)} minutes.")
    if not u or not u.active or not check_password(body.password, u.password_hash):
        web_auth._failed(db, u if u and u.active else None, body.email.strip(), ip, "Failed extension sign-in")
        raise HTTPException(401, "Wrong email or password")
    if u.must_change_password or body.password in web_auth.KNOWN_DEFAULTS:
        raise HTTPException(403, "Sign in to the CredFlow website first and choose your own password.")
    if u.mfa_enabled:
        if not body.code.strip():
            return {"mfa_required": True}
        if not pyotp.TOTP(decrypt_str(u.totp_secret_enc)).verify(body.code.strip().replace(" ", ""), valid_window=1):
            web_auth._failed(db, u, u.name, ip, "Wrong two-factor code (extension)")
            raise HTTPException(401, "Wrong code. Check your authenticator app.")
    elif get_setting(db, "require_mfa") == "true":
        raise HTTPException(403, "Set up two-factor sign-in on the CredFlow website first. Your admin requires it.")
    web_auth._ok(u)
    hours, idle = _limits(db)
    token = "cfs_" + secrets.token_urlsafe(32)
    s = ExtSession(user_id=u.id, token_hash=_hash(token), expires_at=_now() + timedelta(hours=hours), ip=ip,
                   agent=(body.device or request.headers.get("user-agent", ""))[:255])
    db.add(s)
    audit(db, u.name, "Signed in to the Chrome extension" + (" with MFA" if u.mfa_enabled else " (password only)"), ip)
    db.commit()
    return {"mfa_required": False, "token": token, "expires_at": iso(s.expires_at), "idle_minutes": idle, "user": _user_out(db, u)}


def _session(db: Session, authorization: str) -> ExtSession | None:
    token = authorization[7:].strip() if authorization.lower().startswith("bearer ") else ""
    if not token.startswith("cfs_"):
        return None
    return db.scalar(select(ExtSession).where(ExtSession.token_hash == _hash(token)))


def _legacy_user(db: Session, key: str, request: Request) -> User | None:
    """Prototype keys: read-only, only until the cut-off date."""
    k = db.scalar(select(ExtensionToken).where(ExtensionToken.token_hash == _hash(key))) if key else None
    if not k or k.revoked_at or not k.user.active:
        return None
    until = get_setting(db, "legacy_ext_keys_until")
    if not until:
        until = (date.today() + timedelta(days=LEGACY_DAYS)).isoformat()
        set_setting(db, "legacy_ext_keys_until", until)
    if date.today().isoformat() > until or request.method != "GET":
        return None
    k.last_used_at = _now()
    return k.user


def ext_user(request: Request, authorization: str = Header(default=""), x_credflow_key: str = Header(default=""),
             db: Session = Depends(get_db)) -> User:
    s = _session(db, authorization)
    now = _now()
    if s:
        _, idle = _limits(db)
        if s.revoked_at:
            raise HTTPException(401, "You were signed out. Sign in again.")
        if now > _aware(s.expires_at):
            raise HTTPException(401, "Your extension sign-in expired. Sign in again.")
        if (now - _aware(s.last_used_at)).total_seconds() > idle * 60:
            s.revoked_at = now
            db.commit()
            raise HTTPException(401, f"Signed out after {idle} minutes without use. Sign in again.")
        u = s.user
        s.last_used_at = now
    else:
        u = _legacy_user(db, x_credflow_key, request)
        if not u:
            raise HTTPException(401, "Sign in to CredFlow in the extension.")
    if not u.active:
        raise HTTPException(401, "This account is turned off.")
    if u.must_change_password:
        raise HTTPException(403, "Choose your own CredFlow password first.")
    if not u.mfa_enabled and get_setting(db, "require_mfa") == "true":
        raise HTTPException(403, "Set up two-factor sign-in in CredFlow first.")
    request.state.ext_session = s
    access.apply(db, u)
    db.commit()
    return u


@router.post("/ext/auth/logout")
def ext_logout(request: Request, authorization: str = Header(default=""), db: Session = Depends(get_db)):
    s = _session(db, authorization)
    if s and not s.revoked_at:
        s.revoked_at = _now()
        audit(db, s.user.name, "Signed out of the Chrome extension", client_ip(request))
        db.commit()
    return {"ok": True}


@router.get("/ext/auth/me")
def ext_me(request: Request, db: Session = Depends(get_db), user: User = Depends(ext_user)):
    s = request.state.ext_session
    _, idle = _limits(db)
    return {"user": _user_out(db, user), "expires_at": iso(s.expires_at) if s else None, "idle_minutes": idle, "legacy_key": s is None}


# ---------- sessions in CredFlow Settings ----------
@router.get("/extension/sessions")
def list_sessions(db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Your own extension sign-ins; super admins see everyone's."""
    q = select(ExtSession).options(selectinload(ExtSession.user)).order_by(ExtSession.id.desc()).limit(100)
    if user.role != "admin":
        q = q.where(ExtSession.user_id == user.id)
    now = _now()
    rows = db.scalars(q).all()
    legacy = db.scalars(select(ExtensionToken).where(ExtensionToken.revoked_at.is_(None))).all()
    return {
        "sessions": [{"id": s.id, "user": s.user.name, "created_at": iso(s.created_at), "last_used_at": iso(s.last_used_at),
                      "expires_at": iso(s.expires_at), "device": s.agent[:80], "ip": s.ip,
                      "active": not s.revoked_at and now < _aware(s.expires_at)} for s in rows],
        "legacy_keys": len([k for k in legacy if user.role == "admin" or k.user_id == user.id]),
        "legacy_until": get_setting(db, "legacy_ext_keys_until") or None,
    }


@router.post("/extension/sessions/{sid}/revoke")
def revoke_session(sid: int, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    s = db.get(ExtSession, sid)
    if not s or (s.user_id != user.id and user.role != "admin"):
        raise HTTPException(404, "Sign-in not found")
    s.revoked_at = s.revoked_at or _now()
    audit(db, user.name, f"Ended a Chrome extension sign-in of {s.user.name}", client_ip(request))
    db.commit()
    return {"ok": True}


@router.post("/extension/legacy-keys/revoke-all")
def revoke_legacy(request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    q = select(ExtensionToken).where(ExtensionToken.revoked_at.is_(None))
    if user.role != "admin":
        q = q.where(ExtensionToken.user_id == user.id)
    n = 0
    for k in db.scalars(q):
        k.revoked_at, n = _now(), n + 1
    audit(db, user.name, f"Turned off {n} old extension keys", client_ip(request))
    db.commit()
    return {"revoked": n}


@router.post("/extension/keys")
def make_key():
    raise HTTPException(410, "Personal keys were replaced. Sign in inside the new extension with your CredFlow account.")


# ---------- providers ----------
@router.get("/ext/providers")
def ext_providers(q: str = "", group: str = "", specialty: str = "", state: str = "", status: str = "",
                  db: Session = Depends(get_db), user: User = Depends(ext_user)):
    stmt = (select(Provider).options(selectinload(Provider.enrollments), selectinload(Provider.group))
            .where(Provider.archived_at.is_(None)).order_by(Provider.name))
    if q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Provider.name.ilike(like), Provider.npi.ilike(like)))
    if specialty.strip():
        stmt = stmt.where(Provider.specialty.ilike(f"%{specialty.strip()}%"))
    if state.strip():
        stmt = stmt.where(Provider.state == state.strip().upper()[:2])
    if group.strip():
        stmt = stmt.join(Group, Provider.group_id == Group.id).where(Group.name.ilike(f"%{group.strip()}%"))
    rows = []
    for p in db.scalars(stmt):
        stages = [e.stage for e in p.enrollments]
        if status == "open" and not any(s not in (5, 6) for s in stages):
            continue
        if status == "approved" and 5 not in stages:
            continue
        if status == "waiting" and not any(s in (3, 4) for s in stages):
            continue
        rows.append({"id": p.id, "name": p.name, "npi": p.npi, "state": p.state, "specialty": p.specialty,
                     "group": p.group.name if p.group else "", "enrollments": len(stages),
                     "open": sum(1 for s in stages if s not in (5, 6)), "approved": stages.count(5)})
        if len(rows) >= 50:
            break
    return rows


@router.get("/ext/providers/{pid}/fields")
def ext_fields_for(pid: int, request: Request, state: str = "", db: Session = Depends(get_db), user: User = Depends(ext_user)):
    """The values a form may ask for. Restricted values (Tax ID) come masked. No SSN, date of birth or banking."""
    p = _provider(db, pid)
    fields = ext_fields.masked(ext_fields.build(db, p, state))
    enr = [{"id": e.id, "payer": enr_name(e), "state": e.state, "stage": STAGES[e.stage]} for e in sorted(p.enrollments, key=lambda e: e.payer)]
    audit(db, f"{user.name} (Chrome extension)", f"Loaded form values for {p.name}", client_ip(request))
    db.commit()
    have = sum(1 for f in fields.values() if f["has_value"])
    return {"provider": {"id": p.id, "name": p.name, "npi": p.npi, "state": p.state, "specialty": p.specialty},
            "fields": list(fields.values()), "filled_count": have, "missing_count": len(fields) - have, "enrollments": enr}


class RevealIn(BaseModel):
    field: str
    confirm: bool = False
    state: str = ""


@router.post("/ext/providers/{pid}/reveal")
def ext_reveal(pid: int, body: RevealIn, request: Request, db: Session = Depends(get_db), user: User = Depends(ext_user)):
    """Send one restricted value (Tax ID) after the employee confirms. Their role must allow it. Always audited."""
    if body.field not in ext_fields.RESTRICTED:
        raise HTTPException(400, "That field is not restricted")
    if user.role not in get_setting(db, "ext_tin_roles").split(","):
        raise HTTPException(403, "Your role may not use the Tax ID in the extension. Ask an admin.")
    if not body.confirm:
        raise HTTPException(400, "Confirm that this form needs the Tax ID")
    p = _provider(db, pid)
    f = ext_fields.build(db, p, body.state)[body.field]
    audit(db, f"{user.name} (Chrome extension)", f"Revealed {f['label']} of {p.name} to fill a form", client_ip(request))
    db.commit()
    return {"key": body.field, "value": f["value"]}


# ---------- portals and field mappings ----------
def portal_out(x: Portal) -> dict:
    return {"id": x.id, "name": x.name, "domain": x.domain, "adapter": x.adapter, "adapter_version": x.adapter_version,
            "automation": x.automation, "supported_fields": json.loads(x.supported_fields or "[]"), "attach_allowed": x.attach_allowed,
            "enabled": x.enabled, "is_mock": x.is_mock, "test_status": x.test_status, "last_tested_on": iso(x.last_tested_on),
            "notes": x.notes, "updated_by": x.updated_by, "updated_at": iso(x.updated_at),
            "fill_allowed": x.enabled and x.automation == "allowed" and bool(x.domain)}


def mapping_out(m: FieldMapping) -> dict:
    return {"id": m.id, "portal_id": m.portal_id, "portal": m.portal.name if m.portal else "", "page": m.page, "field_id": m.field_id,
            "field_label": m.field_label, "profile_field": m.profile_field,
            "profile_label": ext_fields.CATALOG.get(m.profile_field, (m.profile_field,))[0], "version": m.version, "status": m.status,
            "created_by": m.created_by, "approved_by": m.approved_by, "approved_at": iso(m.approved_at),
            "last_success_at": iso(m.last_success_at), "note": m.note, "created_at": iso(m.created_at)}


def host_of(url: str) -> str:
    try:
        u = urlparse(url)
    except ValueError:
        return ""
    if u.scheme not in ("http", "https"):
        return ""
    host = (u.hostname or "").lower()
    return f"{host}:{u.port}" if u.port else host


def match_portal(db: Session, url: str) -> Portal | None:
    """Exact host, or a subdomain of a listed domain. Mock portals are only matched on this machine (localhost)."""
    host = host_of(url)
    if not host:
        return None
    best = None
    for x in db.scalars(select(Portal).where(Portal.domain != "")):
        d = x.domain.lower()
        if host == d or host.endswith("." + d):
            if best is None or len(d) > len(best.domain):
                best = x
    return best


@router.get("/ext/portals/match")
def ext_match(url: str, db: Session = Depends(get_db), user: User = Depends(ext_user)):
    x = match_portal(db, url)
    if not x:
        return {"status": "not_listed", "portal": None, "mappings": [],
                "message": "This website is not an approved portal. Autofill is off here. You can still copy values by hand."}
    page = urlparse(url).path or "/"
    maps = db.scalars(select(FieldMapping).options(selectinload(FieldMapping.portal))
                      .where(FieldMapping.portal_id == x.id, FieldMapping.status == "approved")).all()
    out = portal_out(x)
    if not x.enabled:
        status, msg = "disabled", "This portal is listed but turned off until its terms and the adapter are checked."
    elif x.automation != "allowed":
        status, msg = "restricted", f"Autofill is not allowed on this portal ({x.automation.replace('_', ' ')}). Copy values by hand."
    else:
        status, msg = "allowed", ""
    return {"status": status, "message": msg, "portal": out,
            "mappings": [mapping_out(m) for m in maps if not m.page or m.page == page] if status == "allowed" else []}


class MappingIn(BaseModel):
    portal_id: int
    page: str = Field(default="", max_length=255)
    field_id: str = Field(min_length=1, max_length=255)
    field_label: str = Field(default="", max_length=500)
    profile_field: str


@router.post("/ext/mappings")
def ext_propose_mapping(body: MappingIn, request: Request, db: Session = Depends(get_db), user: User = Depends(ext_user)):
    """Save 'this field is that profile field'. Managers' and super admins' mappings are approved at once."""
    if user.role == "viewer":
        raise HTTPException(403, "View-only accounts cannot save mappings")
    if body.profile_field not in ext_fields.CATALOG:
        raise HTTPException(400, "Unknown profile field")
    x = db.get(Portal, body.portal_id)
    if not x or not x.enabled or x.automation != "allowed":
        raise HTTPException(400, "Mappings can only be saved on an approved portal")
    old = db.scalar(select(FieldMapping).where(FieldMapping.portal_id == x.id, FieldMapping.page == body.page,
                                               FieldMapping.field_id == body.field_id, FieldMapping.status != "disabled"))
    approve = user.role in ("admin", "manager")
    if old:
        old.profile_field, old.field_label = body.profile_field, body.field_label
        old.version += 1
        old.status = "approved" if approve else "proposed"
        old.created_by = user.name
        m = old
    else:
        m = FieldMapping(portal_id=x.id, page=body.page, field_id=body.field_id, field_label=body.field_label,
                         profile_field=body.profile_field, created_by=user.name, status="approved" if approve else "proposed")
        db.add(m)
    if approve:
        m.approved_by, m.approved_at = user.name, _now()
    audit(db, f"{user.name} (Chrome extension)", f"Mapped field '{body.field_label or body.field_id}' on {x.name} to {body.profile_field}"
          + (" (approved)" if approve else " (waiting for approval)"), client_ip(request))
    db.commit()
    db.refresh(m)
    return mapping_out(m)


class MappingResultIn(BaseModel):
    ok: bool
    label: str = Field(default="", max_length=500)


@router.post("/ext/mappings/{mid}/result")
def ext_mapping_result(mid: int, body: MappingResultIn, db: Session = Depends(get_db), user: User = Depends(ext_user)):
    """The extension reports whether an approved mapping still fits the page. A changed label sends it back for review."""
    m = db.get(FieldMapping, mid)
    if not m or m.status != "approved":
        raise HTTPException(404, "Mapping not found")
    if body.ok:
        m.last_success_at = _now()
    else:
        m.status, m.note = "needs_review", f"Page changed: label is now '{body.label[:200]}'"
    db.commit()
    return {"ok": True, "status": m.status}


class ActivityIn(BaseModel):
    event: str
    provider_id: int | None = None
    portal_id: int | None = None
    host: str = Field(default="", max_length=255)
    filled: int = 0
    skipped: int = 0
    missing: int = 0
    fields: list[str] = []


ACTIVITY = {"scan": "Scanned a form", "fill": "Filled fields", "undo": "Undid autofill", "copy": "Copied a value",
            "highlight": "Highlighted missing fields", "provider": "Selected a provider"}


@router.post("/ext/activity")
def ext_activity(body: ActivityIn, request: Request, db: Session = Depends(get_db), user: User = Depends(ext_user)):
    """Audit trail of what the extension did. Field names only, never values."""
    if body.event not in ACTIVITY:
        raise HTTPException(400, "Unknown event")
    name = ""
    if body.provider_id is not None:
        name = _provider(db, body.provider_id).name  # also checks this person may see the provider
    keys = [k for k in body.fields if k in ext_fields.CATALOG][:80]
    detail = f"{ACTIVITY[body.event]}" + (f" for {name}" if name else "") + (f" on {body.host}" if body.host else "")
    if body.event in ("fill", "undo", "scan"):
        detail += f": {body.filled} filled, {body.skipped} skipped, {body.missing} missing"
    if keys:
        detail += f" ({', '.join(keys)})"
    audit(db, f"{user.name} (Chrome extension)", detail[:1000], client_ip(request))
    if body.event == "fill" and body.portal_id:
        x = db.get(Portal, body.portal_id)
        if x:
            ids = db.scalars(select(FieldMapping).where(FieldMapping.portal_id == x.id, FieldMapping.status == "approved",
                                                        FieldMapping.profile_field.in_(keys))).all()
            for m in ids:
                m.last_success_at = _now()
    db.commit()
    return {"ok": True}


@router.get("/ext/catalog")
def ext_catalog(user: User = Depends(ext_user)):
    return [{"key": k, "label": v[0], "group": v[1], "restricted": k in ext_fields.RESTRICTED} for k, v in ext_fields.CATALOG.items()]


# ---------- portal management (CredFlow website, managers and super admins) ----------
AUTOMATION = ("not_reviewed", "allowed", "restricted", "prohibited")
TEST_STATUS = ("untested", "passing", "failing")


@router.get("/portals")
def list_portals(db: Session = Depends(get_db), user: User = Depends(current_user)):
    rows = db.scalars(select(Portal).order_by(Portal.is_mock.desc(), Portal.name)).all()
    counts = dict(db.execute(select(FieldMapping.portal_id, func.count()).where(FieldMapping.status == "approved").group_by(FieldMapping.portal_id)).all())
    pend = dict(db.execute(select(FieldMapping.portal_id, func.count()).where(FieldMapping.status.in_(("proposed", "needs_review")))
                           .group_by(FieldMapping.portal_id)).all())
    return {"portals": [{**portal_out(x), "mappings": counts.get(x.id, 0), "to_review": pend.get(x.id, 0)} for x in rows],
            "automation": AUTOMATION, "test_status": TEST_STATUS, "fields": [{"key": k, "label": v[0]} for k, v in ext_fields.CATALOG.items()]}


class PortalIn(BaseModel):
    name: str | None = None
    domain: str | None = None
    adapter: str | None = None
    adapter_version: str | None = None
    automation: str | None = None
    supported_fields: list[str] | None = None
    attach_allowed: bool | None = None
    enabled: bool | None = None
    test_status: str | None = None
    last_tested_on: str | None = None
    notes: str | None = None


def _apply_portal(x: Portal, body: PortalIn, db: Session) -> None:
    from ..services import parse_date
    data = body.model_dump(exclude_unset=True)
    if data.get("name") is not None:
        if not data["name"].strip():
            raise HTTPException(400, "Enter the portal name")
        x.name = data["name"].strip()[:255]
    if data.get("domain") is not None:
        d = data["domain"].strip().lower().removeprefix("https://").removeprefix("http://").split("/")[0]
        if d and ("*" in d or "." not in d and not d.startswith("localhost")):
            raise HTTPException(400, "Enter the exact website host, for example portal.example.com")
        if d.startswith(("localhost", "127.0.0.1")) and not x.is_mock:
            raise HTTPException(400, "localhost is only for the mock test portal")
        x.domain = d
    for k in ("adapter", "adapter_version"):
        if data.get(k) is not None:
            setattr(x, k, data[k].strip()[:40])
    if data.get("automation") is not None:
        if data["automation"] not in AUTOMATION:
            raise HTTPException(400, "Unknown automation status")
        x.automation = data["automation"]
    if data.get("test_status") is not None:
        if data["test_status"] not in TEST_STATUS:
            raise HTTPException(400, "Unknown test status")
        x.test_status = data["test_status"]
    if "last_tested_on" in data:
        x.last_tested_on = parse_date(data["last_tested_on"])
    if data.get("supported_fields") is not None:
        x.supported_fields = json.dumps([k for k in data["supported_fields"] if k in ext_fields.CATALOG])
    if data.get("notes") is not None:
        x.notes = data["notes"].strip()[:4000]
    for k in ("attach_allowed", "enabled"):
        if data.get(k) is not None:
            setattr(x, k, data[k])
    if x.enabled and not x.is_mock:
        # A real portal is only switched on after its terms were checked and its adapter passed a test.
        if not x.domain or x.automation != "allowed" or x.test_status != "passing" or not x.last_tested_on:
            raise HTTPException(400, "Before turning a real portal on: set its verified domain, mark automation as allowed "
                                     "after reading its terms, and record a passing test with the date.")


@router.post("/portals")
def add_portal(body: PortalIn, request: Request, db: Session = Depends(get_db), user: User = Depends(manager_user)):
    x = Portal(name="", updated_by=user.name)
    _apply_portal(x, body, db)
    if not x.name:
        raise HTTPException(400, "Enter the portal name")
    db.add(x)
    audit(db, user.name, f"Added portal {x.name}", client_ip(request))
    db.commit()
    return portal_out(x)


@router.patch("/portals/{xid}")
def edit_portal(xid: int, body: PortalIn, request: Request, db: Session = Depends(get_db), user: User = Depends(manager_user)):
    x = db.get(Portal, xid)
    if not x:
        raise HTTPException(404, "Portal not found")
    _apply_portal(x, body, db)
    x.updated_by = user.name
    audit(db, user.name, f"Changed portal {x.name}: {', '.join(body.model_dump(exclude_unset=True))}", client_ip(request))
    db.commit()
    return portal_out(x)


@router.get("/field-mappings")
def list_mappings(status: str = "", portal_id: int | None = None, db: Session = Depends(get_db), user: User = Depends(current_user)):
    q = select(FieldMapping).options(selectinload(FieldMapping.portal)).order_by(FieldMapping.id.desc()).limit(500)
    if status:
        q = q.where(FieldMapping.status == status)
    if portal_id:
        q = q.where(FieldMapping.portal_id == portal_id)
    return [mapping_out(m) for m in db.scalars(q)]


class MappingEditIn(BaseModel):
    status: str | None = None
    profile_field: str | None = None
    note: str | None = None


@router.patch("/field-mappings/{mid}")
def edit_mapping(mid: int, body: MappingEditIn, request: Request, db: Session = Depends(get_db), user: User = Depends(manager_user)):
    m = db.get(FieldMapping, mid)
    if not m:
        raise HTTPException(404, "Mapping not found")
    if body.profile_field is not None:
        if body.profile_field not in ext_fields.CATALOG:
            raise HTTPException(400, "Unknown profile field")
        if body.profile_field != m.profile_field:
            m.profile_field, m.version = body.profile_field, m.version + 1
    if body.status is not None:
        if body.status not in ("approved", "disabled", "proposed"):
            raise HTTPException(400, "Choose approved or disabled")
        m.status = body.status
        if body.status == "approved":
            m.approved_by, m.approved_at, m.note = user.name, _now(), ""
    if body.note is not None:
        m.note = body.note.strip()[:500]
    audit(db, user.name, f"Mapping {m.id} ({m.field_label or m.field_id} -> {m.profile_field}) set to {m.status}", client_ip(request))
    db.commit()
    return mapping_out(m)


# ---------- first start: portal list ----------
SEED_PORTALS = [
    # (name, notes). Real portals start off, without a domain: an admin enters the verified host after checking it.
    ("CAQH Provider Data Portal", "Check CAQH terms of use for browser tools before enabling. Never attest or authorize for a provider."),
    ("Availity Essentials", "Availity terms limit automated access. Review them with Availity before enabling."),
    ("Medicare PECOS", "CMS system. Review CMS rules for assistive tools; signing stays with the provider or authorized official."),
    ("Maryland Medicaid ePREP", "Review Maryland Medicaid ePREP terms before enabling."),
    ("Virginia Medicaid (PRSS)", "Review Virginia Medicaid provider enrollment terms before enabling."),
    ("UnitedHealthcare provider portal", "Review UnitedHealthcare portal terms before enabling."),
    ("Aetna provider portal", "Review Aetna portal terms before enabling."),
    ("Cigna provider portal", "Review Cigna portal terms before enabling."),
    ("CareFirst provider portal", "Review CareFirst portal terms before enabling."),
    ("NPPES", "Review NPPES terms before enabling. NPI data is checked through the public NPPES API already."),
]


def seed_portals(db: Session) -> None:
    from ..config import settings
    if db.scalar(select(func.count()).select_from(Portal)):
        # the test portal uses its own adapter (knows a field the generic rules cannot read)
        for m in db.scalars(select(Portal).where(Portal.is_mock.is_(True), Portal.adapter == "generic")).all():
            m.adapter = "mock"
        db.commit()
        return
    if not settings.production:  # the mock portal is for development and tests only
        db.add(Portal(name="CredFlow mock portal (test only)", domain="localhost:5179", adapter="mock", adapter_version="1",
                      automation="allowed", enabled=True, is_mock=True, test_status="untested",
                      notes="Synthetic test pages from extension/mock-portal. Only used for development and tests."))
    for name, notes in SEED_PORTALS:
        db.add(Portal(name=name, domain="", adapter="generic", automation="not_reviewed", enabled=False, notes=notes))
    db.commit()
