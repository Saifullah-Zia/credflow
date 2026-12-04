"""Licenses, locations, document duplicates and versions, playbook edits."""
import io

PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"


def _upload(client, pid, data, name="license.pdf", doc_type="State medical license"):
    return client.post(f"/api/providers/{pid}/documents", files={"file": (name, io.BytesIO(data), "application/pdf")}, data={"doc_type": doc_type})


def test_licenses_and_verification(client, provider):
    pid = provider["id"]
    r = client.post(f"/api/providers/{pid}/licenses", json={"kind": "State license", "state": "VA", "number": "0101-123", "expires_on": "2028-01-31"})
    assert r.status_code == 200
    lid = r.json()["id"]
    assert client.post(f"/api/licenses/{lid}/verify", json={"note": ""}).status_code == 400
    r = client.post(f"/api/licenses/{lid}/verify", json={"note": "Virginia Board of Medicine lookup"})
    assert r.json()["verified_by"]
    # changing the number clears the verification
    r = client.patch(f"/api/licenses/{lid}", json={"number": "0101-999"})
    assert r.json()["verified_at"] is None
    assert client.post(f"/api/providers/{pid}/licenses", json={"state": "Virginia", "number": "1"}).status_code == 400
    # the VA license is used for a VA enrollment
    client.post(f"/api/licenses/{lid}/verify", json={"note": "Board lookup"})
    client.post(f"/api/providers/{pid}/enrollments/extra", json={"payer": 0, "state": "VA"})
    client.post(f"/api/enrollments/{pid}/0/action?state=VA", json={"action": "prefill"})
    form = client.get(f"/api/enrollments/{pid}/0?state=VA").json()["form"]
    row = next(f for f in form if f["label"].startswith("License #"))
    assert row["value"] == "0101-999" and "(VA)" in row["label"] and row["source"].startswith("Verified")


def test_locations_primary_sets_practice_address(client, provider):
    pid = provider["id"]
    a = client.post(f"/api/providers/{pid}/locations", json={"name": "Main", "address": "1 Main St, Rockville, MD 20850", "state": "MD"}).json()
    b = client.post(f"/api/providers/{pid}/locations", json={"name": "Second", "address": "2 Oak Ave, Bethesda, MD 20814", "state": "MD"}).json()
    assert a["is_primary"] and not b["is_primary"]
    client.patch(f"/api/locations/{b['id']}", json={"is_primary": True})
    d = client.get(f"/api/providers/{pid}").json()
    assert d["practice_address"] == "2 Oak Ave, Bethesda, MD 20814"
    assert [x["is_primary"] for x in d["locations"]] == [True, False]


def test_duplicate_file_refused_and_versions(client, provider):
    pid = provider["id"]
    r1 = _upload(client, pid, PDF + b"%v1")
    assert r1.status_code == 200
    assert _upload(client, pid, PDF + b"%v1", name="again.pdf").status_code == 400  # same bytes
    r2 = _upload(client, pid, PDF + b"%v2", name="renewed.pdf")
    new = r2.json()
    assert any(c["id"] == r1.json()["id"] for c in new["replace_candidates"])
    assert client.post(f"/api/documents/{new['id']}/replaces", json={"old_id": r1.json()["id"]}).status_code == 200
    v = client.get(f"/api/documents/{new['id']}/versions").json()
    assert [x["id"] for x in v] == [new["id"], r1.json()["id"]] and v[1]["archived_at"]


def test_playbook_edit_needs_source_to_verify(client):
    r = client.put("/api/playbooks/3", json={"data": {"timeline": "About 75 days"}, "verified": True})
    assert r.status_code == 400
    r = client.put("/api/playbooks/3", json={"data": {"timeline": "About 75 days", "followup_days": 30}, "source": "aetna.com, checked by phone", "verified": True})
    assert r.status_code == 200 and r.json()["verified"] and r.json()["timeline"] == "About 75 days"
    meta = client.get("/api/meta").json()
    assert meta["playbooks"][3]["followup_days"] == 30
    assert client.put("/api/playbooks/3", json={"data": {"type": "Government"}}).status_code == 400
    r = client.put("/api/playbooks/0", json={"state": "MD", "data": {"note": "Use Novitas JL"}, "source": "novitas-solutions.com"})
    assert r.status_code == 200 and r.json()["text"] == "Use Novitas JL" and not r.json()["verified"]


def test_playbook_edit_without_check_clears_verified(client):
    client.put("/api/playbooks/4", json={"data": {"timeline": "About 90 days"}, "source": "payer site", "verified": True})
    r = client.put("/api/playbooks/4", json={"data": {"timeline": "About 90 days"}, "source": "payer site"})
    assert r.json()["verified"]  # same text, still verified
    r = client.put("/api/playbooks/4", json={"data": {"timeline": "About 120 days"}, "source": "payer site"})
    assert not r.json()["verified"]
