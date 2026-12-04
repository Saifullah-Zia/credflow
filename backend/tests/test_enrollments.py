"""Enrollment steps: nothing is marked done without what proves it."""
import io
import zipfile


def _act(client, pid, payer, action, state="", **body):
    q = f"?state={state}" if state else ""
    return client.post(f"/api/enrollments/{pid}/{payer}/action{q}", json={"action": action, **body})


def _stage(client, pid, payer, state=""):
    q = f"?state={state}" if state else ""
    return client.get(f"/api/enrollments/{pid}/{payer}{q}").json()["stage"]


def test_full_path_with_signature(client, provider):
    pid = provider["id"]
    assert _stage(client, pid, 0) == 0
    assert _act(client, pid, 0, "send_signature").status_code == 400  # data not prepared yet
    assert _act(client, pid, 0, "prefill").status_code == 200
    assert _act(client, pid, 0, "submit", reference="X1").status_code == 400  # not signed yet
    assert _act(client, pid, 0, "send_signature").status_code == 200
    assert _stage(client, pid, 0) == 2
    assert _act(client, pid, 0, "signature_received", date="2026-12-01").status_code == 200
    assert _stage(client, pid, 0) == 7
    r = _act(client, pid, 0, "submit")
    assert r.status_code == 400 and "confirmation" in r.json()["detail"]
    assert _act(client, pid, 0, "submit", reference="PECOS-123").status_code == 200
    e = client.get(f"/api/enrollments/{pid}/0").json()
    assert e["stage"] == 3 and e["submission_ref"] == "PECOS-123"
    assert _act(client, pid, 0, "check", payer_status="info_requested", note="Asked for CV").status_code == 200
    assert client.get(f"/api/enrollments/{pid}/0").json()["payer_status"] == "info_requested"
    keys = [q["kind"] for q in client.get("/api/dashboard").json()["queue"] if q.get("pid") == pid]
    assert "info" in keys
    assert _act(client, pid, 0, "approve").status_code == 400  # no ID and no confirmation note
    assert _act(client, pid, 0, "approve", payer_provider_id="PTAN99", date="2026-12-02").status_code == 200
    e = client.get(f"/api/enrollments/{pid}/0").json()
    assert e["stage"] == 5 and e["recred_due"]


def test_no_signature_path_and_reference_waiver(client, provider):
    pid = provider["id"]
    _act(client, pid, 3, "prefill")
    assert _act(client, pid, 3, "no_signature").status_code == 200
    assert _stage(client, pid, 3) == 7
    assert _act(client, pid, 3, "submit", no_reference=True).status_code == 200
    assert _stage(client, pid, 3) == 3


def test_rejection_needs_reason_and_can_start_over(client, provider):
    pid = provider["id"]
    assert _act(client, pid, 3, "deny").status_code == 400
    assert _act(client, pid, 3, "deny", note="Specialty not accepted").status_code == 200
    assert _stage(client, pid, 3) == 8
    assert _act(client, pid, 3, "reopen").status_code == 200
    e = client.get(f"/api/enrollments/{pid}/3").json()
    assert e["stage"] == 0 and e["denied"] is True


def test_extra_state_enrollment(client, provider):
    pid = provider["id"]
    r = client.post(f"/api/providers/{pid}/enrollments/extra", json={"payer": 0, "state": "MD"})
    assert r.status_code == 400  # practice state goes through Add or remove payers
    assert client.post(f"/api/providers/{pid}/enrollments/extra", json={"payer": 0, "state": "VA"}).status_code == 200
    assert _stage(client, pid, 0, "VA") == 0
    assert _act(client, pid, 0, "prefill", state="VA").status_code == 200
    assert _stage(client, pid, 0, "VA") == 1 and _stage(client, pid, 0) == 0  # the MD one did not move
    d = client.get(f"/api/providers/{pid}").json()
    assert any(e["state"] == "VA" for e in d["enrollments"])


def test_package_zip(client, provider):
    pid = provider["id"]
    _act(client, pid, 0, "prefill")
    r = client.get(f"/api/enrollments/{pid}/0/package")
    assert r.status_code == 200 and r.headers["content-type"] == "application/zip"
    z = zipfile.ZipFile(io.BytesIO(r.content))
    assert "Application data.pdf" in z.namelist()
    assert z.read("Application data.pdf").startswith(b"%PDF")


def test_archive_and_restore(client, provider):
    pid = provider["id"]
    assert client.delete(f"/api/providers/{pid}").status_code == 200
    assert pid not in [p["id"] for p in client.get("/api/providers").json()]
    assert pid in [p["id"] for p in client.get("/api/providers?archived=true").json()]
    assert client.post(f"/api/providers/{pid}/restore").status_code == 200
    assert pid in [p["id"] for p in client.get("/api/providers").json()]
