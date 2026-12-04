"""Sign-in, password rules, roles and lockout."""
from conftest import login_as


def _add_user(client, email, role="specialist", pw="Temp-Pass-1234"):
    r = client.post("/api/users", json={"name": email.split("@")[0], "email": email, "role": role, "password": pw})
    assert r.status_code == 200, r.text


def test_not_signed_in_is_refused():
    from fastapi.testclient import TestClient
    from app.main import app
    assert TestClient(app).get("/api/providers").status_code == 401


def test_new_user_must_choose_password(client):
    _add_user(client, "newbie@test.local")
    c = login_as("newbie@test.local", "Temp-Pass-1234")
    assert c.get("/api/auth/me").json()["must_change_password"] is True
    r = c.get("/api/providers")
    assert r.status_code == 403 and "password" in r.json()["detail"]
    # weak and repeated passwords are refused
    assert c.post("/api/auth/password", json={"current": "Temp-Pass-1234", "new": "Temp-Pass-1234"}).status_code == 400
    assert c.post("/api/auth/password", json={"current": "Temp-Pass-1234", "new": "ChangeMe123!"}).status_code == 400
    assert c.post("/api/auth/password", json={"current": "Temp-Pass-1234", "new": "My-Own-Pass-987"}).status_code == 200
    assert c.get("/api/providers").status_code == 200


def test_viewer_can_read_but_not_change(client):
    _add_user(client, "viewer@test.local", role="viewer")
    c = login_as("viewer@test.local", "Temp-Pass-1234")
    c.post("/api/auth/password", json={"current": "Temp-Pass-1234", "new": "Viewer-Pass-987"})
    assert c.get("/api/providers").status_code == 200
    r = c.post("/api/providers", json={"name": "Should Not Save"})
    assert r.status_code == 403 and "view only" in r.json()["detail"]


def test_required_mfa_blocks_until_set_up(client):
    _add_user(client, "mfa@test.local")
    c = login_as("mfa@test.local", "Temp-Pass-1234")
    c.post("/api/auth/password", json={"current": "Temp-Pass-1234", "new": "Mfa-User-Pass-55"})
    assert client.patch("/api/settings", json={"require_mfa": True}).status_code == 400  # admin has no MFA yet
    import pyotp
    secret = client.post("/api/auth/mfa/setup").json()["secret"]
    assert client.post("/api/auth/mfa/enable", json={"code": pyotp.TOTP(secret).now()}).status_code == 200
    assert client.patch("/api/settings", json={"require_mfa": True}).status_code == 200
    try:
        r = c.get("/api/providers")
        assert r.status_code == 403 and "two-factor" in r.json()["detail"]
        assert c.post("/api/auth/mfa/setup").status_code == 200  # setup itself stays open
    finally:
        client.patch("/api/settings", json={"require_mfa": False})
    assert c.get("/api/providers").status_code == 200


def test_lockout_after_five_wrong_passwords(client):
    _add_user(client, "lock@test.local")
    from fastapi.testclient import TestClient
    from app.main import app
    c = TestClient(app)
    codes = [c.post("/api/auth/login", json={"email": "lock@test.local", "password": "wrong-password"}).status_code for _ in range(6)]
    assert codes[:5] == [401] * 5 and codes[5] == 429
    uid = next(u["id"] for u in client.get("/api/users").json() if u["email"] == "lock@test.local")
    assert client.post(f"/api/users/{uid}/unlock").status_code == 200


def test_upload_rejects_fake_pdf(client, provider):
    files = {"file": ("license.pdf", b"this is not a pdf", "application/pdf")}
    r = client.post(f"/api/providers/{provider['id']}/documents", files=files)
    assert r.status_code == 400
