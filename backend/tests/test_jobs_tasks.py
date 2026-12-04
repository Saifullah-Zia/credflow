"""Daily check and team tasks."""
from datetime import date, timedelta


def test_daily_check_drafts_once(client, provider):
    from app.db import SessionLocal
    from app.models import Enrollment
    pid = provider["id"]
    with SessionLocal() as db:
        e = db.query(Enrollment).filter_by(provider_id=pid, payer=0, state="").one()
        e.stage, e.submitted_on = 3, date.today() - timedelta(days=45)
        db.commit()
    r = client.post("/api/daily/run")
    assert r.status_code == 200
    assert any(provider["name"] in d for d in r.json()["drafted"])
    assert client.get(f"/api/enrollments/{pid}/0").json()["stage"] == 4
    # running again must not draft a second email for the same application
    r = client.post("/api/daily/run")
    assert not any(provider["name"] in d for d in r.json()["drafted"])
    pending = [f for f in client.get("/api/followups").json() if f["provider_id"] == pid and f["status"] == "pending"]
    assert len(pending) == 1


def test_tasks_from_dashboard_are_not_doubled(client, provider):
    r = client.post("/api/tasks", json={"title": "Call payer", "provider_id": provider["id"], "source_key": f"test:{provider['id']}"})
    assert r.status_code == 200
    tid = r.json()["id"]
    r = client.post("/api/tasks", json={"title": "Call payer again", "source_key": f"test:{provider['id']}"})
    assert r.status_code == 400
    assert tid in [t["id"] for t in client.get("/api/tasks?view=mine").json()]
    assert client.post("/api/tasks/bulk", json={"ids": [tid], "status": "done"}).status_code == 200
    assert tid in [t["id"] for t in client.get("/api/tasks?view=done").json()]
    assert client.delete(f"/api/tasks/{tid}").status_code == 200
