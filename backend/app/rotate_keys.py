"""Change the encryption key and the login secret key.

Run with the backend STOPPED, after a backup:  python -m app.rotate_keys
Everything encrypted (SSN, date of birth, two-factor secrets, stored documents) is re-encrypted with a
new key, then backend/.env gets the new ENCRYPTION_KEY and SECRET_KEY. Everyone has to sign in again.
"""
import base64
import os
import secrets
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken, MultiFernet
from sqlalchemy import select

from .config import ENV_FILE, settings
from .db import SessionLocal
from .models import Provider, User


def _set_env(values: dict[str, str]) -> None:
    lines = ENV_FILE.read_text(encoding="utf-8").splitlines()
    for key, value in values.items():
        for i, line in enumerate(lines):
            if line.startswith(key + "="):
                lines[i] = f"{key}={value}"
                break
        else:
            lines.append(f"{key}={value}")
    ENV_FILE.write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    old = Fernet(settings.encryption_key.encode())
    new_key = base64.urlsafe_b64encode(os.urandom(32)).decode()
    new = Fernet(new_key.encode())
    both = MultiFernet([new, old])
    problems: list[str] = []

    def again(token: str | None, what: str) -> str | None:
        if not token:
            return token
        try:
            return both.rotate(token.encode()).decode()
        except InvalidToken:
            problems.append(what)
            return token

    # 1. Documents: write re-encrypted copies next to the originals first.
    store = Path(settings.storage_dir)
    files = sorted(p for p in store.glob("*.bin"))
    pending: list[tuple[Path, Path]] = []
    for f in files:
        try:
            data = both.rotate(f.read_bytes())
        except InvalidToken:
            problems.append(f"file {f.name}")
            continue
        tmp = f.with_suffix(".bin.new")
        tmp.write_bytes(data)
        pending.append((tmp, f))

    # 2. Database fields.
    with SessionLocal() as db:
        n = 0
        for u in db.scalars(select(User)):
            u.totp_secret_enc = again(u.totp_secret_enc, f"user {u.email} two-factor secret")
            n += 1
        for p in db.scalars(select(Provider)):
            p.ssn_enc = again(p.ssn_enc, f"provider {p.id} SSN")
            p.dob_enc = again(p.dob_enc, f"provider {p.id} date of birth")
            n += 1
        db.commit()

    # 3. Swap the files in, then save the new keys.
    for tmp, f in pending:
        os.replace(tmp, f)
    _set_env({"ENCRYPTION_KEY": new_key, "SECRET_KEY": secrets.token_urlsafe(48)})

    print(f"Re-encrypted {len(pending)} documents and the encrypted fields of {n} users and providers.")
    print("New ENCRYPTION_KEY and SECRET_KEY saved in backend/.env. Everyone must sign in again.")
    if problems:
        print(f"{len(problems)} items could not be read with the old key and were left as they were:")
        for x in problems:
            print("  -", x)


if __name__ == "__main__":
    main()
