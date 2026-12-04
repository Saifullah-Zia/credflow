"""Chrome extension API: sign-in sessions, fields, Tax ID reveal, portals and field mappings. Synthetic data only."""
import secrets
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.main import app
from conftest import ADMIN_PW


def _ext_login(email="admin@test.local", pw=ADMIN_PW):
    c = TestClient(app)
    r = c.post("/api/ext/auth/login", json={"email": email, "password": pw, "device": "pytest"})
    assert r.status_code == 200, r.text
    c.headers["Authorization"] = "Bearer " + r.json()["token"]
    return c, r.json()


def test_sign_in_session_expiry_and_logout(client):
    anon = TestClient(app)
    assert anon.get("/api/ext/providers").status_code == 401
    assert anon.post("/api/ext/auth/login", json={"email": "admin@test.local", "password": "wrong-one"}).status_code == 401
    ext, info = _ext_login()
    assert info["token"].startswith("cfs_") and info["user"]["role"] == "admin" and info["idle_minutes"] == 30
    assert ext.get("/api/ext/auth/me").status_code == 200
    # the web cookie does not work on extension routes and the token does not work on web routes
    assert client.get("/api/ext/providers").status_code == 401
    assert TestClient(app, headers=ext.headers).get("/api/providers").status_code == 401
    # idle timeout
    from app.db import SessionLocal
    from app.models import ExtSession
    with SessionLocal() as db:
        s = db.query(ExtSession).order_by(ExtSession.id.desc()).first()
        s.last_used_at = datetime.now(timezone.utc) - timedelta(minutes=31)
        db.commit()
    r = ext.get("/api/ext/auth/me")
    assert r.status_code == 401 and "without use" in r.json()["detail"]
    # logout revokes; listed in Settings
    ext, _ = _ext_login()
    assert ext.post("/api/ext/auth/logout").status_code == 200
    assert ext.get("/api/ext/auth/me").status_code == 401
    rows = client.get("/api/extension/sessions").json()["sessions"]
    assert rows and not rows[0]["active"]
    assert client.post("/api/extension/keys").status_code == 410  # old personal keys can no longer be made


def test_must_change_password_cannot_use_extension(client):
    n = secrets.randbelow(10**6)
    client.post("/api/users", json={"name": f"New {n}", "email": f"new{n}@test.local", "role": "specialist", "password": "Temp-Start-Pass-1"})
    r = TestClient(app).post("/api/ext/auth/login", json={"email": f"new{n}@test.local", "password": "Temp-Start-Pass-1"})
    assert r.status_code == 403


def test_fields_mask_tin_and_never_send_ssn_dob(client, provider):
    pid = provider["id"]
    client.patch(f"/api/providers/{pid}", json={"tin": "12-3456789", "ssn": "123-45-6789", "dob": "01/02/1980", "suffix": "MD",
                                                "practice_address": "10 Main St, Rockville, MD 20850"})
    ext, _ = _ext_login()
    d = ext.get(f"/api/ext/providers/{pid}/fields").json()
    f = {x["key"]: x for x in d["fields"]}
    assert f["tin"]["value"] == "" and f["tin"]["masked"].endswith("6789") and f["tin"]["restricted"]
    assert f["practice_city"]["value"] == "Rockville" and f["practice_zip"]["value"] == "20850"
    assert f["suffix"]["value"] == "MD" and f["school_name"]["value"] == "" and f["school_name"]["trust"] == ""
    text = str(d)
    assert "123-45-6789" not in text and "123456789" not in text and "1980" not in text
    assert ext.post(f"/api/ext/providers/{pid}/reveal", json={"field": "tin"}).status_code == 400  # needs confirm
    assert ext.post(f"/api/ext/providers/{pid}/reveal", json={"field": "npi", "confirm": True}).status_code == 400
    r = ext.post(f"/api/ext/providers/{pid}/reveal", json={"field": "tin", "confirm": True})
    assert r.json()["value"] == "12-3456789"
    audit = client.get("/api/audit?limit=20").json()
    assert any("Revealed Tax ID" in a["action"] for a in audit)


def test_portals_and_mappings(client):
    ext, _ = _ext_login()
    m = ext.get("/api/ext/portals/match", params={"url": "http://localhost:5179/classic.html"}).json()
    assert m["status"] == "allowed" and m["portal"]["is_mock"]
    other = ext.get("/api/ext/portals/match", params={"url": "https://unknown-portal.example.org/apply"}).json()
    assert other["status"] == "not_listed"
    portals = client.get("/api/portals").json()["portals"]
    caqh = next(p for p in portals if p["name"].startswith("CAQH"))
    assert not caqh["enabled"] and caqh["domain"] == ""
    # a real portal cannot be switched on before terms and a passing test are recorded
    assert client.patch(f"/api/portals/{caqh['id']}", json={"enabled": True}).status_code == 400
    assert client.patch(f"/api/portals/{caqh['id']}", json={"domain": "localhost:9999"}).status_code == 400
    pid = m["portal"]["id"]
    r = ext.post("/api/ext/mappings", json={"portal_id": pid, "page": "/classic.html", "field_id": "prov_xyz", "field_label": "Odd label",
                                           "profile_field": "caqh_id"})
    assert r.status_code == 200 and r.json()["status"] == "approved"  # super admin: approved at once
    assert ext.post("/api/ext/mappings", json={"portal_id": pid, "field_id": "a", "profile_field": "ssn"}).status_code == 400
    m = ext.get("/api/ext/portals/match", params={"url": "http://localhost:5179/classic.html"}).json()
    mid = next(x["id"] for x in m["mappings"] if x["field_id"] == "prov_xyz")
    ext.post(f"/api/ext/mappings/{mid}/result", json={"ok": False, "label": "Something else"})
    assert next(x for x in client.get("/api/field-mappings").json() if x["id"] == mid)["status"] == "needs_review"
    assert client.patch(f"/api/field-mappings/{mid}", json={"status": "approved"}).json()["status"] == "approved"
    # activity log keeps field names, never values
    assert ext.post("/api/ext/activity", json={"event": "fill", "host": "localhost:5179", "filled": 3, "fields": ["npi", "evil<script>"]}).status_code == 200
    last = client.get("/api/audit?limit=5").json()
    assert any("Filled fields" in a["action"] and "npi" in a["action"] and "script" not in a["action"] for a in last)


def test_assigned_mode_applies_to_extension(client, provider):
    from conftest import login_as
    n = secrets.randbelow(10**6)
    email = f"ext{n}@test.local"
    client.post("/api/users", json={"name": f"Ext {n}", "email": email, "role": "specialist", "password": "Temp-Start-Pass-1"})
    c = login_as(email, "Temp-Start-Pass-1")
    c.post("/api/auth/password", json={"current": "Temp-Start-Pass-1", "new": "Own-Pass-Ext-99"})
    ext, info = _ext_login(email, "Own-Pass-Ext-99")
    assert info["user"]["can_reveal_tin"]
    client.patch("/api/settings", json={"provider_access": "assigned"})
    try:
        assert ext.get("/api/ext/providers").json() == []
        assert ext.get(f"/api/ext/providers/{provider['id']}/fields").status_code == 404
        uid = next(u["id"] for u in client.get("/api/users").json() if u["email"] == email)
        client.put(f"/api/users/{uid}/providers", json={"provider_ids": [provider["id"]]})
        assert [p["id"] for p in ext.get("/api/ext/providers").json()] == [provider["id"]]
        assert ext.post("/api/ext/mappings", json={"portal_id": 1, "field_id": "x", "profile_field": "npi"}).status_code == 200
    finally:
        client.patch("/api/settings", json={"provider_access": "all"})


def test_catalog_in_sync_with_extension():
    """The extension's matching rules use the same field keys as the backend."""
    import re
    from pathlib import Path
    from app.ext_fields import CATALOG
    ts = Path(__file__).resolve().parents[2] / "extension" / "src" / "shared" / "catalog.ts"
    if not ts.exists():
        return  # backend deployed without the extension folder
    keys = re.findall(r"^  ([a-z0-9_]+): \{ label:", ts.read_text(encoding="utf-8"), re.M)
    assert keys == list(CATALOG)
