"""Scheduled jobs.

daily  (every day after 6:00): drafts follow-ups that are due (they wait for approval, nothing is sent),
       flags overdue tasks, and counts what needs attention soon.
weekly (Mondays after 6:00): a summary of last week's work.

Every run is saved in job_runs. run_key is unique (for example "daily:2026-12-04"), so the same day's job
cannot run twice, even with two copies of the backend running. A failed run is tried again on the next round,
up to MAX_ATTEMPTS times; after that it shows as a failure on the dashboard and in Settings.
"""
import json
import threading
import time
import traceback
import uuid
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import selectinload

from . import credfile
from .db import SessionLocal
from .models import Document, Enrollment, EnrollmentEvent, FollowUp, JobRun, Provider, Task
from .payers import FOLLOWUP_AFTER_DAYS, PANEL_CLOSED
from .services import create_followup, days_left, days_pending, enr_name, event, log, pending_followup, set_setting

RUN_AFTER_HOUR = 6
MAX_ATTEMPTS = 3
STALE_MINUTES = 30  # a run still "running" after this long was cut off (server restart) and may be tried again
_lock = threading.Lock()


def _plural(n: int, word: str, many: str | None = None) -> str:
    return f"{n} {word if n == 1 else (many or word + 's')}"


# ---------- the work ----------
def daily_work(db, who: str) -> dict:
    today = date.today()
    providers = db.scalars(select(Provider).where(Provider.archived_at.is_(None))
                           .options(selectinload(Provider.enrollments).selectinload(Enrollment.followups),
                                    selectinload(Provider.documents), selectinload(Provider.work_history))).all()
    drafted, expiring, expired, caqh, retry, recred, unchecked, incomplete = [], 0, 0, 0, 0, 0, 0, 0
    for p in providers:
        c = days_left(p.caqh_attest_due)
        if c is not None and c <= 14:
            caqh += 1
        for d in p.documents:
            dl = days_left(d.expires_on)
            if dl is not None and dl < 0:
                expired += 1
            elif dl is not None and dl <= 30:
                expiring += 1
        if any(e.stage < 5 for e in p.enrollments) and not credfile.file_summary(credfile.checklist(p))["ready"]:
            incomplete += 1
        for e in p.enrollments:
            if e.stage == 3 and e.submitted_on and days_pending(e) >= FOLLOWUP_AFTER_DAYS and not pending_followup(e):
                e.stage = 4
                create_followup(db, e, None)
                event(db, e, f"No decision after {days_pending(e)} days. Follow-up email drafted by the daily check, waiting for approval")
                drafted.append(f"{p.name}, {enr_name(e)}")
            if e.stage in (3, 4) and (today - (e.last_checked or e.submitted_on or today)).days > 21:
                unchecked += 1
            if e.stage == PANEL_CLOSED and e.retry_on and e.retry_on <= today:
                retry += 1
            rd = days_left(e.recred_due) if e.stage == 5 else None
            if rd is not None and rd <= 90:
                recred += 1
    overdue = db.scalars(select(Task).options(selectinload(Task.assignee))
                         .where(Task.status == "open", Task.due_on.is_not(None), Task.due_on < today)).all()
    late_by: dict[str, int] = {}
    for t in overdue:
        k = t.assignee.name if t.assignee else "Nobody"
        late_by[k] = late_by.get(k, 0) + 1

    parts = []
    if drafted:
        parts.append(f"{_plural(len(drafted), 'follow-up email')} drafted for approval")
    if overdue:
        parts.append(f"{_plural(len(overdue), 'task')} past due (" + ", ".join(f"{k} {v}" for k, v in sorted(late_by.items())) + ")")
    if unchecked:
        parts.append(f"{_plural(unchecked, 'submitted application')} not checked in 3 weeks")
    if expired:
        parts.append(f"{_plural(expired, 'document')} expired")
    if expiring:
        parts.append(f"{_plural(expiring, 'document')} expire within 30 days")
    if caqh:
        parts.append(f"{_plural(caqh, 'CAQH re-attestation')} due within 14 days")
    if incomplete:
        parts.append(f"{_plural(incomplete, 'provider')} with an incomplete credentialing file")
    if retry:
        parts.append(f"{_plural(retry, 'closed panel')} to ask about again")
    if recred:
        parts.append(f"{_plural(recred, 're-credentialing', 're-credentialings')} due within 90 days")
    text = "Daily check: " + ("; ".join(parts) if parts else "nothing new needs attention")
    log(db, who, text, "/followups" if drafted else "/dashboard")
    summary = {"at": datetime.now().isoformat(timespec="minutes"), "text": text, "drafted": drafted, "overdue_tasks": len(overdue),
               "unchecked": unchecked, "expired": expired, "expiring": expiring, "caqh": caqh, "incomplete": incomplete,
               "retry": retry, "recred": recred}
    set_setting(db, "last_daily_run", today.isoformat())
    set_setting(db, "last_daily_summary", json.dumps(summary))
    return summary


def weekly_work(db, who: str) -> dict:
    end = datetime.now(timezone.utc)
    start = end - timedelta(days=7)

    def events_like(*words: str) -> int:
        q = select(func.count()).select_from(EnrollmentEvent).where(EnrollmentEvent.at >= start)
        from sqlalchemy import or_
        return db.scalar(q.where(or_(*[EnrollmentEvent.text.like(w) for w in words]))) or 0

    r = {
        "from": start.date().isoformat(), "to": end.date().isoformat(),
        "submitted": events_like("Submitted to %"),
        "approved": events_like("Approved:%"),
        "rejected": events_like("Denied by %"),
        "followups_sent": db.scalar(select(func.count()).select_from(FollowUp).where(FollowUp.decided_at >= start, FollowUp.status.in_(("sent", "sent_manual")))) or 0,
        "documents": db.scalar(select(func.count()).select_from(Document).where(Document.uploaded_at >= start)) or 0,
        "tasks_done": db.scalar(select(func.count()).select_from(Task).where(Task.done_at >= start)) or 0,
        "new_providers": db.scalar(select(func.count()).select_from(Provider).where(Provider.created_at >= start)) or 0,
    }
    r["text"] = (f"Weekly report {r['from']} to {r['to']}: {_plural(r['submitted'], 'application')} submitted, {r['approved']} approved, "
                 f"{r['rejected']} rejected, {_plural(r['followups_sent'], 'follow-up')} sent, {_plural(r['documents'], 'document')} added, "
                 f"{_plural(r['tasks_done'], 'task')} done, {_plural(r['new_providers'], 'new provider')}.")
    log(db, who, r["text"], "/settings")
    set_setting(db, "last_weekly_report", json.dumps(r))
    return r


JOBS = {"daily": daily_work, "weekly": weekly_work}


# ---------- running safely ----------
def _claim(db, job: str, key: str, who: str) -> JobRun | None:
    """Take this run for ourselves, or None if it is done or someone else is on it."""
    run = db.scalar(select(JobRun).where(JobRun.run_key == key))
    now = datetime.now(timezone.utc)
    if run is None:
        run = JobRun(job=job, run_key=key, status="running", attempts=1, started_by=who)
        db.add(run)
        try:
            db.commit()
        except IntegrityError:  # another process took it at the same moment
            db.rollback()
            return None
        return run
    started = run.started_at if run.started_at.tzinfo else run.started_at.replace(tzinfo=timezone.utc)
    stale = run.status == "running" and (now - started).total_seconds() > STALE_MINUTES * 60
    if (run.status == "failed" and run.attempts < MAX_ATTEMPTS) or stale:
        run.status, run.attempts, run.started_at, run.error = "running", run.attempts + 1, now, ""
        db.commit()
        return run
    return None


def run_job(job: str, key: str | None = None, who: str = "Schedule") -> dict | None:
    """Run one job. Returns its summary, or None when it already ran (or is running) for this key."""
    key = key or f"{job}:{date.today().isoformat()}"
    with _lock, SessionLocal() as db:
        run = _claim(db, job, key, who)
        if not run:
            return None
        try:
            summary = JOBS[job](db, "Daily check" if who == "Schedule" else who)
            run.status, run.summary, run.finished_at = "ok", summary.get("text", ""), datetime.now(timezone.utc)
            db.commit()
            return summary
        except Exception as ex:
            db.rollback()
            run = db.get(JobRun, run.id)
            run.status, run.finished_at = "failed", datetime.now(timezone.utc)
            run.error = f"{ex.__class__.__name__}: {ex}"[:2000]
            if run.attempts >= MAX_ATTEMPTS:
                log(db, "System", f"The {job} job failed {run.attempts} times and stopped trying today: {run.error[:200]}. Ask your IT person to look at the backend window.", "/settings")
            db.commit()
            print(f"  {job} job failed (try {run.attempts}):", traceback.format_exc(limit=3))
            raise


def run_daily(who: str = "Daily check") -> dict:
    """Run the daily job now (the Settings button). It always runs; drafting skips anything already drafted."""
    return run_job("daily", f"daily:{date.today().isoformat()}:manual:{uuid.uuid4().hex[:12]}", who) or {}


def run_weekly(who: str) -> dict:
    return run_job("weekly", f"weekly:{date.today().isoformat()}:manual:{uuid.uuid4().hex[:12]}", who) or {}


def failures() -> list[dict]:
    """Jobs that gave up today, for the dashboard and Settings."""
    with SessionLocal() as db:
        rows = db.scalars(select(JobRun).where(JobRun.status == "failed", JobRun.attempts >= MAX_ATTEMPTS,
                                               JobRun.started_at >= datetime.now(timezone.utc) - timedelta(days=2))).all()
        return [{"job": r.job, "error": r.error, "at": r.started_at.isoformat()} for r in rows]


def _tick() -> None:
    now = datetime.now()
    if now.hour < RUN_AFTER_HOUR:
        return
    for job, key in (("daily", f"daily:{date.today().isoformat()}"),
                     *((("weekly", f"weekly:{date.today().isoformat()}"),) if now.weekday() == 0 else ())):
        try:
            s = run_job(job, key)
            if s:
                print(f"  {job} job:", s.get("text", ""))
        except Exception:
            pass  # recorded in job_runs; tried again next round


def _inbox_tick() -> None:
    """Check the mailbox every 30 minutes when an admin has turned it on."""
    from . import inbox
    with SessionLocal() as db:
        if not inbox.enabled(db):
            return
        from .models import AppSetting
        last = db.get(AppSetting, "inbox_last_sync")
        if last and (datetime.now(timezone.utc) - datetime.fromisoformat(last.value)).total_seconds() < 1800:
            return
        try:
            inbox.sync(db)
        except Exception as ex:
            db.rollback()
            print("  Inbox check failed:", ex)


def _loop() -> None:
    time.sleep(20)  # let the app finish starting
    while True:
        _tick()
        _inbox_tick()
        time.sleep(600)


def start() -> None:
    threading.Thread(target=_loop, name="scheduled-jobs", daemon=True).start()
