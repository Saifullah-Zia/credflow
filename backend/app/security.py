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


def current_user(
    db: Session = Depends(get_db), cf_session: str | None = Cookie(default=None)
) -> User:
    uid = read_token(cf_session) if cf_session else None
    user = db.get(User, uid) if uid else None
    if not user or not user.active:
        raise HTTPException(status_code=401, detail="Not signed in")
    now = datetime.now(timezone.utc)
    last = user.last_active
    if last is None or (now - (last if last.tzinfo else last.replace(tzinfo=timezone.utc))).total_seconds() > 300:
        user.last_active = now
        db.commit()
    return user


def admin_user(user: User = Depends(current_user)) -> User:
    if user.role != "admin":
        raise HTTPException(status_code=403, detail="Admins only")
    return user


def client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    return fwd.split(",")[0].strip() if fwd else (request.client.host if request.client else "")
