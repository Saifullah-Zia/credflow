import time
from datetime import datetime, timedelta, timezone

import pyotp
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import settings
from ..db import get_db
from ..models import User
from ..security import (COOKIE_NAME, check_password, client_ip, current_user, decrypt_str, encrypt_str, hash_password,
                        make_token, read_token)
from ..services import audit, get_setting, log

router = APIRouter(prefix="/api/auth", tags=["auth"])

MAX_TRIES = 5            # wrong passwords or codes in a row before the account is locked
LOCK_MINUTES = 15
IP_LIMIT = 20            # failed sign-ins from one computer within the window
_ip_fails: dict[str, list[float]] = {}
# Passwords that were published in old versions of the docs. Anyone still using one must change it.
KNOWN_DEFAULTS = ("ChangeMe123!",)


def _ip_blocked(ip: str) -> bool:
    now = time.time()
    recent = [t for t in _ip_fails.get(ip, []) if now - t < LOCK_MINUTES * 60]
    _ip_fails[ip] = recent
    return len(recent) >= IP_LIMIT


def _locked(u: User) -> int:
    """Minutes left on a lock, 0 when not locked."""
    if not u.locked_until:
        return 0
    until = u.locked_until if u.locked_until.tzinfo else u.locked_until.replace(tzinfo=timezone.utc)
    left = (until - datetime.now(timezone.utc)).total_seconds()
    return int(left // 60) + 1 if left > 0 else 0


def _failed(db: Session, u: User | None, who: str, ip: str, what: str) -> None:
    _ip_fails.setdefault(ip, []).append(time.time())
    if u:
        u.failed_logins = (u.failed_logins or 0) + 1
        if u.failed_logins >= MAX_TRIES:
            u.locked_until = datetime.now(timezone.utc) + timedelta(minutes=LOCK_MINUTES)
            u.failed_logins = 0
            audit(db, u.name, f"Account locked for {LOCK_MINUTES} minutes after {MAX_TRIES} failed tries", ip)
    audit(db, who, what, ip)
    db.commit()


def _ok(u: User) -> None:
    u.failed_logins, u.locked_until = 0, None


def user_out(u: User, db: Session) -> dict:
    return {"id": u.id, "email": u.email, "name": u.name, "role": u.role, "mfa_enabled": u.mfa_enabled,
            "mfa_required": get_setting(db, "require_mfa") == "true", "must_change_password": u.must_change_password}


def _set_session(resp: Response, u: User) -> None:
    resp.set_cookie(COOKIE_NAME, make_token(u.id), httponly=True, samesite="lax", secure=settings.cookie_secure,
                    max_age=settings.session_hours * 3600, path="/")


class LoginIn(BaseModel):
    email: str
    password: str


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    ip = client_ip(request)
    if _ip_blocked(ip):
        raise HTTPException(429, f"Too many failed sign-ins from this computer. Wait {LOCK_MINUTES} minutes and try again.")
    u = db.scalar(select(User).where(func.lower(User.email) == body.email.strip().lower()))
    if u and _locked(u):
        raise HTTPException(429, f"This account is locked after too many wrong tries. Try again in {_locked(u)} minutes, or ask an admin.")
    if not u or not u.active or not check_password(body.password, u.password_hash):
        _failed(db, u if u and u.active else None, body.email.strip(), ip, "Failed sign-in")
        raise HTTPException(401, "Wrong email or password")
    if body.password in KNOWN_DEFAULTS:
        u.must_change_password = True
    if not u.mfa_enabled:
        _ok(u)
    if u.mfa_enabled:
        return {"mfa_required": True, "mfa_token": make_token(u.id, "mfa", minutes=5)}
    _set_session(response, u)
    audit(db, u.name, "Signed in (password only)", client_ip(request))
    log(db, u.name, "Signed in")
    db.commit()
    return {"mfa_required": False, "user": user_out(u, db)}


class MfaIn(BaseModel):
    mfa_token: str
    code: str


@router.post("/mfa")
def login_mfa(body: MfaIn, request: Request, response: Response, db: Session = Depends(get_db)):
    uid = read_token(body.mfa_token, "mfa")
    u = db.get(User, uid) if uid else None
    if not u or not u.mfa_enabled:
        raise HTTPException(401, "Sign-in expired. Start again.")
    if _locked(u):
        raise HTTPException(429, f"This account is locked after too many wrong tries. Try again in {_locked(u)} minutes, or ask an admin.")
    if not pyotp.TOTP(decrypt_str(u.totp_secret_enc)).verify(body.code.strip().replace(" ", ""), valid_window=1):
        _failed(db, u, u.name, client_ip(request), "Wrong two-factor code")
        raise HTTPException(401, "Wrong code. Check your authenticator app.")
    _ok(u)
    _set_session(response, u)
    audit(db, u.name, "Signed in with MFA", client_ip(request))
    log(db, u.name, "Signed in")
    db.commit()
    return {"user": user_out(u, db)}


@router.post("/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    uid = read_token(request.cookies.get(COOKIE_NAME, ""))
    u = db.get(User, uid) if uid else None
    if u:
        audit(db, u.name, "Signed out", client_ip(request))
        db.commit()
    response.delete_cookie(COOKIE_NAME, path="/")
    return {"ok": True}


@router.get("/me")
def me(user: User = Depends(current_user), db: Session = Depends(get_db)):
    return user_out(user, db)


@router.post("/mfa/setup")
def mfa_setup(user: User = Depends(current_user), db: Session = Depends(get_db)):
    secret = pyotp.random_base32()
    user.totp_secret_enc = encrypt_str(secret)
    db.commit()
    uri = pyotp.TOTP(secret).provisioning_uri(name=user.email, issuer_name="CredFlow AI")
    return {"secret": secret, "otpauth_uri": uri}


class CodeIn(BaseModel):
    code: str


@router.post("/mfa/enable")
def mfa_enable(body: CodeIn, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    secret = decrypt_str(user.totp_secret_enc)
    if not secret or not pyotp.TOTP(secret).verify(body.code.strip().replace(" ", ""), valid_window=1):
        raise HTTPException(400, "That code is not right. Check the time on your phone and try again.")
    user.mfa_enabled = True
    audit(db, user.name, "Turned on two-factor sign-in", client_ip(request))
    db.commit()
    return user_out(user, db)


class PasswordIn(BaseModel):
    current: str
    new: str


@router.post("/password")
def change_password(body: PasswordIn, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if not check_password(body.current, user.password_hash):
        raise HTTPException(400, "Current password is wrong")
    if len(body.new) < 10:
        raise HTTPException(400, "Use at least 10 characters")
    if body.new == body.current:
        raise HTTPException(400, "Choose a password different from the current one")
    if body.new in KNOWN_DEFAULTS or body.new.lower() in (user.email.lower(), "password123", "1234567890"):
        raise HTTPException(400, "This password is too easy to guess. Choose another one.")
    user.password_hash = hash_password(body.new)
    user.must_change_password = False
    audit(db, user.name, "Changed password", client_ip(request))
    db.commit()
    return {"ok": True}
