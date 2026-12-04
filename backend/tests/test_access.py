"""Provider-level access: 'all' keeps today's behaviour, 'assigned' hides unassigned providers on every route."""
import io
import secrets

from conftest import login_as

PDF = b"%PDF-1.4\n%access test\n%%EOF\n"


def _user(client, role="specialist"):
    n = secrets.randbelow(10**6)
    email, pw = f"spec{n}@test.local", "Temp-Start-Pass-1"
    assert client.post("/api/users", json={"name": f"Spec {n}", "email": email, "role": role, "password": pw}).status_code == 200
    c = login_as(email, pw)
    assert c.post("/api/auth/password", json={"current": pw, "new": "Own-Pass-Spec-99"}).status_code == 200
    uid = next(u["id"] for u in client.get("/api/users").json() if u["email"] == email)
    return c, uid


def _mode(client, m):
    assert client.patch("/api/settings", json={"provider_access": m}).status_code == 200


def test_assigned_mode_hides_unassigned_everywhere(client, provider):
    pid = provider["id"]
    other = client.post("/api/providers", json={"name": "Dr. Hidden Example", "state": "VA"}).json()["id"]
    client.put(f"/api/providers/{other}/payers", json={"payers": [0]})
    doc = client.post(f"/api/providers/{other}/documents", files={"file": ("cv.pdf", io.BytesIO(PDF + b"%h"), "application/pdf")},
                      data={"doc_type": "CV"}).json()["id"]
    lic = client.post(f"/api/providers/{other}/licenses", json={"kind": "State license", "state": "VA", "number": "H-1"}).json()["id"]
    spec, uid = _user(client)
    try:
        # default mode: everyone sees all (nobody lost access by the upgrade)
        assert client.get("/api/meta").json()["provider_access"] == "all"
        assert any(p["id"] == other for p in spec.get("/api/providers").json())
        _mode(client, "assigned")
        assert spec.get("/api/providers").json() == []
        client.put(f"/api/users/{uid}/providers", json={"provider_ids": [pid]})
        ids = [p["id"] for p in spec.get("/api/providers").json()]
        assert ids == [pid]
        # direct lookups of the hidden provider and its records all answer 404
        for url in [f"/api/providers/{other}", f"/api/enrollments/{other}/0", f"/api/documents/{doc}/file", f"/api/documents/{doc}/versions"]:
            assert spec.get(url).status_code == 404, url
        assert spec.patch(f"/api/licenses/{lic}", json={"number": "X"}).status_code == 404
        assert spec.post(f"/api/providers/{other}/documents", files={"file": ("a.pdf", io.BytesIO(PDF), "application/pdf")},
                         data={"doc_type": "CV"}).status_code == 404
        # lists are filtered too
        assert all(d["provider_id"] != other for d in spec.get("/api/documents").json())
        board = spec.get("/api/enrollments").json()
        assert all(r["id"] != other for r in board["rows"])
        assert "Dr. Hidden Example" not in str(spec.get("/api/dashboard").json())
        # a provider the specialist adds is assigned to them
        mine = spec.post("/api/providers", json={"name": "Dr. Own Example"}).json()["id"]
        assert spec.get(f"/api/providers/{mine}").status_code == 200
        # managers and super admins still see everyone
        assert client.get(f"/api/providers/{other}").status_code == 200
        mgr, _ = _user(client, "manager")
        assert mgr.get(f"/api/providers/{other}").status_code == 200
        assert spec.get("/api/access").status_code == 403 and mgr.get("/api/access").status_code == 200
    finally:
        _mode(client, "all")
    assert spec.get(f"/api/providers/{other}").status_code == 200


def test_profile_fields_education_contacts_board(client, provider):
    pid = provider["id"]
    r = client.patch(f"/api/providers/{pid}", json={"suffix": "MD", "fax": "301-555-0111"}).json()
    assert r["suffix"] == "MD" and r["fax"] == "301-555-0111"
    e = client.post(f"/api/providers/{pid}/education", json={"kind": "Residency", "institution": "Example Hospital", "program": "Family Medicine",
                                                            "start": "2015-07-01", "end": "2018-06-30"})
    assert e.status_code == 200
    assert client.post(f"/api/providers/{pid}/education", json={"kind": "Residency", "institution": "X", "start": "2018-01-01", "end": "2017-01-01"}).status_code == 400
    c = client.post(f"/api/providers/{pid}/contacts", json={"kind": "reference", "name": "Dr. Ref Example", "phone": "301-555-0122"})
    assert c.status_code == 200
    b = client.post(f"/api/providers/{pid}/licenses", json={"kind": "Board certification", "issuer": "ABFM", "specialty": "Family Medicine", "expires_on": "2030-12-31"})
    assert b.status_code == 200 and b.json()["state"] == ""
    d = client.get(f"/api/providers/{pid}").json()
    assert d["education"][0]["institution"] == "Example Hospital" and d["contacts"][0]["name"] == "Dr. Ref Example"
