"""Nightly backup: the database (pg_dump) and the stored documents, into  <project>/backups/daily-YYYY-MM-DD.

Run:  python -m app.backup      (Windows Task Scheduler runs backend/backup.cmd every night)
Keeps the last 14 daily backups. backend/.env is NOT copied: keep your own copy of it in a safe place,
because the documents and SSNs in a backup can only be opened with its ENCRYPTION_KEY.
"""
import glob
import os
import shutil
import subprocess
import sys
from datetime import date
from pathlib import Path
from urllib.parse import unquote, urlparse

from .config import BASE_DIR, settings

KEEP = 14
DEST = BASE_DIR.parent / "backups"


def _pg_dump() -> str:
    found = shutil.which("pg_dump")
    if found:
        return found
    hits = sorted(glob.glob(r"C:\Program Files\PostgreSQL\*\bin\pg_dump.exe"))
    if not hits:
        raise SystemExit("pg_dump not found. Install PostgreSQL client tools or add them to PATH.")
    return hits[-1]


def main() -> None:
    url = settings.database_url
    if not url.startswith("postgresql"):
        raise SystemExit("Backups are set up for PostgreSQL only.")
    u = urlparse(url.replace("+psycopg", ""))
    out = DEST / f"daily-{date.today().isoformat()}"
    tmp = out.with_name(out.name + ".partial")
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir(parents=True)

    env = dict(os.environ, PGPASSWORD=unquote(u.password or ""))
    r = subprocess.run([_pg_dump(), "-h", u.hostname or "localhost", "-p", str(u.port or 5432), "-U", unquote(u.username or ""),
                        "-F", "c", "-f", str(tmp / "credflow.dump"), u.path.lstrip("/")], env=env, capture_output=True, text=True)
    if r.returncode != 0:
        shutil.rmtree(tmp, ignore_errors=True)
        raise SystemExit(f"Database backup failed: {r.stderr.strip()}")
    shutil.copytree(settings.storage_dir, tmp / "storage")
    (tmp / "README.txt").write_text(
        "CredFlow AI backup\n\nRestore the database:  pg_restore --clean -d credflow credflow.dump\n"
        "Copy storage\\ back to backend\\storage.\nYou need the ENCRYPTION_KEY from the backend/.env that was in use on this date.\n",
        encoding="utf-8")
    shutil.rmtree(out, ignore_errors=True)
    tmp.rename(out)

    old = sorted(DEST.glob("daily-*"))[:-KEEP]
    for d in old:
        shutil.rmtree(d, ignore_errors=True)
    size = sum(f.stat().st_size for f in out.rglob("*") if f.is_file())
    print(f"Backup saved to {out} ({size / 1_000_000:.1f} MB). Removed {len(old)} old backups.")


if __name__ == "__main__":
    try:
        main()
    except SystemExit as e:
        print(e, file=sys.stderr)
        raise
