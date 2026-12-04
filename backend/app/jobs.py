"""Daily automatic jobs.

Once a day (after 6:00, or at start up if today's run was missed) the app:
  * drafts a follow-up email for every application with no decision after FOLLOWUP_AFTER_DAYS days
    (the email still waits for approval on the Follow-ups page; nothing is sent on its own)
  * counts what needs attention soon and writes one summary line to the activity log.
"""
import json
import threading
import time
from datetime import date, datetime

from sqlalchemy import select
from sqlalchemy.orm import selectinload

from .db import SessionLocal
from .models import Enrollment, Provider
from .payers import FOLLOWUP_AFTER_DAYS, PANEL_CLOSED
from .services import create_followup, days_left, days_pending, enr_name, event, get_setting, log, pending_followup, set_setting

RUN_AFTER_HOUR = 6
_lock = threading.Lock()


def run_daily(who: str = "Daily check") -> dict:
    with _lock, SessionLocal() as db:
        today = date.today()
        providers = db.scalars(select(Provider).where(Provider.archived_at.is_(None))
                               .options(selectinload(Provider.enrollments).selectinload(Enrollment.followups),
                                        selectinload(Provider.documents))).all()
        drafted, expiring, expired, caqh, retry, recred = [], 0, 0, 0, 0, 0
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
            for e in p.enrollments:
                if e.stage == 3 and e.submitted_on and days_pending(e) >= FOLLOWUP_AFTER_DAYS and not pending_followup(e):
                    e.stage = 4
                    create_followup(db, e, None)
                    event(db, e, f"No decision after {days_pending(e)} days. Follow-up email drafted by the daily check, waiting for approval")
                    drafted.append(f"{p.name}, {enr_name(e)}")
                if e.stage == PANEL_CLOSED and e.retry_on and e.retry_on <= today:
                    retry += 1
                rd = days_left(e.recred_due) if e.stage == 5 else None
                if rd is not None and rd <= 90:
                    recred += 1

        parts = []
        if drafted:
            parts.append(f"{len(drafted)} follow-up email{'s' if len(drafted) != 1 else ''} drafted for approval")
        if expired:
            parts.append(f"{expired} document{'s' if expired != 1 else ''} expired")
        if expiring:
            parts.append(f"{expiring} document{'s' if expiring != 1 else ''} expire within 30 days")
        if caqh:
            parts.append(f"{caqh} CAQH re-attestation{'s' if caqh != 1 else ''} due within 14 days")
        if retry:
            parts.append(f"{retry} closed panel{'s' if retry != 1 else ''} to ask about again")
        if recred:
            parts.append(f"{recred} re-credentialing{'s' if recred != 1 else ''} due within 90 days")
        text = "Daily check: " + ("; ".join(parts) if parts else "nothing new needs attention")
        log(db, who, text, "/followups" if drafted else "/dashboard")
        summary = {"at": datetime.now().isoformat(timespec="minutes"), "text": text, "drafted": drafted,
                   "expired": expired, "expiring": expiring, "caqh": caqh, "retry": retry, "recred": recred}
        set_setting(db, "last_daily_run", today.isoformat())
        set_setting(db, "last_daily_summary", json.dumps(summary))
        db.commit()
        return summary


def _due() -> bool:
    if datetime.now().hour < RUN_AFTER_HOUR:
        return False
    with SessionLocal() as db:
        return get_setting(db, "last_daily_run") != date.today().isoformat()


def _loop() -> None:
    time.sleep(20)  # let the app finish starting
    while True:
        try:
            if _due():
                print("  Daily check:", run_daily()["text"])
        except Exception as ex:  # keep the thread alive; try again next round
            print("  Daily check failed:", ex)
        time.sleep(600)


def start() -> None:
    threading.Thread(target=_loop, name="daily-jobs", daemon=True).start()
