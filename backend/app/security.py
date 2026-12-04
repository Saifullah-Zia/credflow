"""Passwords, sessions, field/file encryption and the current-user dependency."""
from datetime import datetime, timedelta, timezone

import bcrypt
import jwt
from cryptography.fernet import Fernet, InvalidToken
from fastapi import Cookie, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db
from .models import User

COOKIE_NAME = "cf_session"
_fernet = Fernet(settings.encryption_key.encode())


# ---------- passwords ----------
def hash_password(pw: str) -> str:
    return bcrypt.hashpw(pw.encode(), bcrypt.gensalt()).decode()


def check_password(pw: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(pw.encode(), hashed.encode())
    except ValueError:
        return False


# ---------- encryption ----------
def encrypt_str(value: str | None) -> str | None:
    if not value:
        return None
    return _fernet.encrypt(value.encode()).decode()


def decrypt_str(value: str | None) -> str:
    if not value:
        return ""
    try:
        return _fernet.decrypt(value.encode()).decode()
    except InvalidToken:
        return "[cannot decrypt: wrong ENCRYPTION_KEY]"


def encrypt_bytes(data: bytes) -> bytes:
    return _fernet.encrypt(data)


def decrypt_bytes(data: bytes) -> bytes:
    return _fernet.decrypt(data)


# ---------- tokens ----------
def make_token(user_id: int, purpose: str = "session", minutes: int | None = None) -> str:
    exp = datetime.now(timezone.utc) + timedelta(minutes=minutes or settings.session_hours * 60)
    return jwt.encode({"sub": str(user_id), "purpose": purpose, "exp": exp}, settings.secret_key, algorithm="HS256")


def read_token(token: str, purpose: str = "session") -> int | None:
    try:
        data = jwt.decode(token, settings.secret_key, algorithms=["HS256"])
    except jwt.PyJWTError:
        return None
    if data.get("purpose") != purpose:
        return None
    return int(data["sub"])


# Paths a user may still reach while they must change a temporary password or set up two-factor sign-in.
OPEN_PATHS = ("/api/auth/", "/api/meta")
READ_METHODS = ("GET", "HEAD", "OPTIONS")
READ_ONLY_POSTS = ("/api/assistant/ask",)  # POST, but changes nothing


def current_user(
    request: Request, db: Session = Depends(get_db), cf_session: str | None = Cookie(default=None)
) -> User:
    uid = read_token(cf_session) if cf_session else None
    user = db.get(User, uid) if uid else None
    if not user or not user.active:
        raise HTTPException(status_code=401, detail="Not signed in")
    path = request.url.path
    if not path.startswith(OPEN_PATHS):
        if user.must_change_password:
            raise HTTPException(403, "Choose your own password first (Settings, My account).")
        if not user.mfa_enabled and _mfa_required(db):
            raise HTTPException(403, "Set up two-factor sign-in first. Your admin requires it.")
        if user.role == "viewer" and request.method not in READ_METHODS and path not in READ_ONLY_POSTS:
            raise HTTPException(403, "Your account can view only. Ask an admin to make this change.")
    now = datetime.now(timezone.utc)
    last = user.last_active
    if last is None or (now - (last if last.tzinfo else last.replace(tzinfo=timezone.utc))).total_seconds() > 300:
        user.last_active = now
        db.commit()
    from . import access
    access.apply(db, user)  # provider-level access for everything this request reads
    return user


def _mfa_required(db: Session) -> bool:
    from .models import AppSetting
    row = db.get(AppSetting, "require_mfa")
    return bool(row and row.value == "true")


def admin_user(user: User = Depends(current_user)) -> User:
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Super admins only")
    return user


def manager_user(user: User = Depends(current_user)) -> User:
    """Super admins and managers: provider assignments, field mapping approval, portal settings."""
    if user.role not in ("admin", "manager"):
        raise HTTPException(status_code=403, detail="Managers and super admins only")
    return user


def client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    return fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "")
