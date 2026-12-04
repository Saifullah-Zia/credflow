"""Job safety, provider upload links, inbox matching, assistant and the extension key."""
import io
from datetime import date, datetime, timedelta, timezone

PDF = b"%PDF-1.4\n%link test\n%%EOF\n"


def test_same_job_key_runs_once_and_failures_retry(client, monkeypatch):
    from app import jobs
    key = f"daily:test-{datetime.now().timestamp()}"
    assert jobs.run_job("daily", key, "Test") is not None
    assert jobs.run_job("daily", key, "Test") is None  # already done
    calls = {"n": 0}

    def boom(db, who):
        calls["n"] += 1
        raise RuntimeError("database gone")
    monkeypatch.setitem(jobs.JOBS, "weekly", boom)
    key = f"weekly:test-{datetime.now().timestamp()}"
    for _ in range(5):
        try:
            jobs.run_job("weekly", key, "Test")
        except RuntimeError:
            pass
    assert calls["n"] == jobs.MAX_ATTEMPTS  # gives up after 3 tries
    assert any(f["job"] == "weekly" for f in jobs.failures())
    runs = client.get("/api/jobs").json()["runs"]
    assert any(r["status"] == "failed" and r["attempts"] == jobs.MAX_ATTEMPTS for r in runs)


def test_provider_link_flow(client, provider):
    from fastapi.testclient import TestClient
    from app.main import app
    pid = provider["id"]
    r = client.post(f"/api/providers/{pid}/links", json={"docs": ["Malpractice COI"], "questions": ["contact", "caqh"], "days": 7})
    token, lid = r.json()["token"], r.json()["id"]
    anon = TestClient(app)  # no sign-in
    v = anon.get(f"/api/public/links/{token}").json()
    assert v["docs"] == [{"type": "Malpractice COI", "received": False}]
    assert "ssn" not in str(v).lower() and "npi" not in v
    assert anon.get("/api/public/links/not-a-real-token").status_code == 404
    up = anon.post(f"/api/public/links/{token}/upload", files={"file": ("coi.pdf", io.BytesIO(PDF), "application/pdf")}, data={"doc_type": "DEA certificate"})
    assert up.status_code == 400  # not what was asked for
    up = anon.post(f"/api/public/links/{token}/upload", files={"file": ("coi.pdf", io.BytesIO(PDF), "application/pdf")}, data={"doc_type": "Malpractice COI"})
    assert up.status_code == 200
    assert anon.get(f"/api/public/links/{token}").json()["docs"][0]["received"] is True
    assert anon.post(f"/api/public/links/{token}/answers", json={"phone": "301-555-0100", "caqh_id": "99887766"}).status_code == 200
    # answers are not applied until a person does it
    assert client.get(f"/api/providers/{pid}").json()["caqh_id"] != "99887766"
    assert client.post(f"/api/links/{lid}/apply", json={"field": "caqh_id"}).status_code == 200
    assert client.get(f"/api/providers/{pid}").json()["caqh_id"] == "99887766"
    client.post(f"/api/links/{lid}/revoke")
    assert anon.get(f"/api/public/links/{token}").status_code == 410


def test_inbox_matching_and_apply(client, provider):
    from app import inbox
    from app.db import SessionLocal
    from app.models import Enrollment, InboundEmail, Provider
    from sqlalchemy.orm import selectinload
    pid = provider["id"]
    client.post(f"/api/enrollments/{pid}/3/action", json={"action": "prefill"})
    client.post(f"/api/enrollments/{pid}/3/action", json={"action": "no_signature"})
    client.post(f"/api/enrollments/{pid}/3/action", json={"action": "submit", "reference": "AET-778899"})
    with SessionLocal() as db:
        provs = db.query(Provider).options(selectinload(Provider.enrollments)).all()
        r = inbox.analyse("Your Aetna application AET-778899", "network@aetna.com",
                          "Dear Doctor, we need additional information. Please provide your malpractice certificate.", provs)
        assert r and r["confidence"] == "high" and r["kind"] == "info_request"
        e = db.query(Enrollment).filter_by(provider_id=pid, payer=3).one()
        eid = e.id
        assert r["enrollment_id"] == e.id
        assert inbox.analyse("Lunch on Friday?", "friend@example.com", "See you there", provs) is None
        m = InboundEmail(message_id=f"<t{pid}@x>", from_addr="network@aetna.com", subject="Your Aetna application AET-778899",
                         body="need more", provider_id=pid, enrollment_id=e.id, kind="info_request", confidence="high")
        db.add(m)
        db.commit()
        mid = m.id
    assert any(x["id"] == mid for x in client.get("/api/inbox").json()["emails"])
    r = client.post(f"/api/inbox/{mid}/apply", json={"kind": "info_request"})
    assert r.status_code == 200
    assert client.get(f"/api/enrollments/{pid}/3").json()["payer_status"] == "info_requested"
    assert client.post(f"/api/inbox/{mid}/apply", json={"kind": "info_request"}).status_code == 400  # only once
    assert [x["id"] for x in client.get(f"/api/enrollment-emails/{eid}").json()] == [mid]


def test_assistant_demo_and_confirmed_drafts(client, provider):
    from app.db import SessionLocal
    from app.models import Enrollment
    pid = provider["id"]
    with SessionLocal() as db:
        e = db.query(Enrollment).filter_by(provider_id=pid, payer=0, state="").one()
        e.stage, e.submitted_on = 3, date.today() - timedelta(days=70)
        db.commit()
        eid = e.id
    r = client.post("/api/assistant/ask", json={"question": "Which applications have been pending over 60 days?"}).json()
    assert provider["name"] in r["answer"]
    r = client.post("/api/assistant/ask", json={"question": f"What is missing for {provider['name']}?"}).json()
    assert provider["name"] in r["answer"] and "credentialing file" in r["answer"]
    r = client.post("/api/assistant/ask", json={"question": "Prepare follow-ups for pending Medicare applications"}).json()
    ids = [i["enrollment_id"] for i in r["proposal"]["items"]]
    assert eid in ids
    assert client.get(f"/api/enrollments/{pid}/0").json()["stage"] == 3  # nothing changed yet
    d = client.post("/api/assistant/draft-followups", json={"enrollment_ids": [eid]}).json()
    assert len(d["drafted"]) == 1 and client.get(f"/api/enrollments/{pid}/0").json()["stage"] == 4
