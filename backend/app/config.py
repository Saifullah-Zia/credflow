"""App settings, read from environment variables and backend/.env."""
import base64
import os
import secrets
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent
ENV_FILE = BASE_DIR / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ENV_FILE, extra="ignore")

    environment: str = "development"  # development | production
    anthropic_api_key: str = ""
    database_url: str = ""
    secret_key: str = ""
    encryption_key: str = ""
    admin_email: str = "admin@yourcompany.com"
    admin_password: str = ""  # empty: a random first password is made and printed once
    seed_sample_data: bool = True
    cookie_secure: bool = False
    storage_dir: str = str(BASE_DIR / "storage")
    session_hours: int = 12
    # Outgoing email (Google Workspace / Gmail: smtp.gmail.com with an app password)
    smtp_host: str = "smtp.gmail.com"
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    mail_from_name: str = ""
    # Production (Railway)
    cors_origins: str = ""  # comma separated, e.g. https://app.example.com,chrome-extension://<extension id>
    run_jobs: bool = True  # set false on extra replicas; jobs are also protected by a database lock
    log_level: str = "INFO"

    @property
    def production(self) -> bool:
        return self.environment.lower() == "production"


def _ensure_env_file() -> None:
    """Create backend/.env with fresh secrets on first start (development only; production reads real environment variables)."""
    if os.environ.get("ENVIRONMENT", "").lower() == "production":
        return
    if not ENV_FILE.exists():
        example = BASE_DIR / ".env.example"
        ENV_FILE.write_text(example.read_text(encoding="utf-8") if example.exists() else "", encoding="utf-8")
    text = ENV_FILE.read_text(encoding="utf-8")
    lines = text.splitlines()
    generated = {
        "SECRET_KEY": secrets.token_urlsafe(48),
        "ENCRYPTION_KEY": base64.urlsafe_b64encode(os.urandom(32)).decode(),
    }
    changed = False
    for key, value in generated.items():
        if os.environ.get(key):
            continue
        found = False
        for i, line in enumerate(lines):
            if line.startswith(key + "="):
                found = True
                if not line.split("=", 1)[1].strip():
                    lines[i] = f"{key}={value}"
                    changed = True
        if not found:
            lines.append(f"{key}={value}")
            changed = True
    if changed:
        ENV_FILE.write_text("\n".join(lines) + "\n", encoding="utf-8")


_ensure_env_file()
settings = Settings()

if not settings.database_url:
    settings.database_url = f"sqlite:///{(BASE_DIR / 'credflow.db').as_posix()}"
elif settings.database_url.startswith("postgres://"):
    settings.database_url = "postgresql+psycopg://" + settings.database_url[len("postgres://"):]
elif settings.database_url.startswith("postgresql://"):
    settings.database_url = "postgresql+psycopg://" + settings.database_url[len("postgresql://"):]

if settings.production:
    missing = [k for k in ("database_url", "secret_key", "encryption_key") if not os.environ.get(k.upper())]
    if missing:
        raise RuntimeError("Production needs these environment variables: " + ", ".join(m.upper() for m in missing))
    if settings.database_url.startswith("sqlite"):
        raise RuntimeError("Production needs PostgreSQL (DATABASE_URL), not SQLite")
    settings.cookie_secure = True  # HTTPS only
    settings.seed_sample_data = False  # never load sample providers into production

Path(settings.storage_dir).mkdir(parents=True, exist_ok=True)
