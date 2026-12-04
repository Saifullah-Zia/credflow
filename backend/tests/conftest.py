"""Test setup. Everything runs against a throwaway SQLite database with fake sample providers.

Nothing here touches the real database, the real documents or the real keys in backend/.env,
no email is sent, and no AI calls are made.
"""
import base64
import os
import secrets
import sys
import tempfile
from pathlib import Path

_tmp = Path(tempfile.mkdtemp(prefix="credflow-test-"))
os.environ.update({
    "DATABASE_URL": f"sqlite:///{(_tmp / 'test.db').as_posix()}",
    "STORAGE_DIR": str(_tmp / "storage"),
    "SECRET_KEY": secrets.token_urlsafe(32),
    "ENCRYPTION_KEY": base64.urlsafe_b64encode(os.urandom(32)).decode(),
    "ANTHROPIC_API_KEY": "",
    "SMTP_PASSWORD": "",
    "ADMIN_EMAIL": "admin@test.local",
    "ADMIN_PASSWORD": "First-Test-Pass-1",
    "SEED_SAMPLE_DATA": "true",
    "CREDFLOW_NO_JOBS": "1",
})
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402

ADMIN_PW = "Admin-Test-Pass-22"


@pytest.fixture(scope="session")
def client():
    with TestClient(app) as c:
        # First sign-in uses the start password and must choose a new one.
        r = c.post("/api/auth/login", json={"email": "admin@test.local", "password": "First-Test-Pass-1"})
        assert r.status_code == 200, r.text
        if r.json()["user"]["must_change_password"]:
            r = c.post("/api/auth/password", json={"current": "First-Test-Pass-1", "new": ADMIN_PW})
            assert r.status_code == 200, r.text
        yield c


def login_as(email: str, password: str) -> TestClient:
    c = TestClient(app)
    r = c.post("/api/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, r.text
    return c


@pytest.fixture()
def provider(client):
    """A fresh fake provider in Maryland with Medicare Individual (0) and Aetna (3)."""
    n = secrets.randbelow(10**6)
    r = client.post("/api/providers", json={"name": f"Dr. Test Person {n}", "specialty": "Family Medicine",
                                            "state": "MD", "email": f"test{n}@example.com"})
    assert r.status_code == 200, r.text
    pid = r.json()["id"]
    r = client.put(f"/api/providers/{pid}/payers", json={"payers": [0, 3]})
    assert r.status_code == 200, r.text
    return client.get(f"/api/providers/{pid}").json()
