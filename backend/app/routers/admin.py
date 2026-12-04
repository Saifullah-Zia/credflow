import json
from collections import defaultdict
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import access, ai, mailer, playbooks, portals
from ..db import get_db
from ..models import AIUsage, AuditLog, FollowUp, Provider, ProviderAssignment, Task, User
from ..payers import PAYER_INFO, PAYER_STATUS, STAGE_ORDER, AI_MODELS, CDS_STATES, DISCLOSURES, DOC_TYPES, MEDICAID_STATES, PAYERS, PLAYBOOKS, STAGES, STEP_OWNERS
from ..security import admin_user, client_ip, current_user, hash_password, manager_user
from ..services import DEFAULT_SETTINGS, all_settings, audit, get_setting, iso, log, set_setting

router = APIRouter(prefix="/api", tags=["admin"])


@router.get("/meta")
def meta(db: Session = Depends(get_db), user: User = Depends(current_user)):
    s = all_settings(db)
    return {
        "payers": PAYERS, "payer_info": PAYER_INFO, "stages": STAGES, "stage_order": STAGE_ORDER, "payer_status": PAYER_STATUS, "playbooks": playbooks.current(db), "step_owners": STEP_OWNERS, "medicaid_states": MEDICAID_STATES,
        "doc_types": DOC_TYPES, "models": AI_MODELS, "ai_live": ai.ai_live(), "settings": s,
        "model_name": AI_MODELS.get(s["ai_model"], AI_MODELS["sonnet"])["name"],
        "apply_steps": portals.APPLY_STEPS, "payer_links": {j: [portals._l(x) for x in v] for j, v in portals.PAYER_LINKS.items()},
        "disclosure_questions": DISCLOSURES, "cds_states": sorted(CDS_STATES),
        "email_live": mailer.email_live(), "email_from": mailer.email_from(),
        "payer_emails": [get_setting(db, f"payer_email_{j}") for j in range(len(PAYERS))],
        "pending_followups": db.scalar(select(func.count()).select_from(FollowUp).where(FollowUp.status == "pending")) or 0,
        "my_tasks": db.scalar(select(func.count()).select_from(Task).where(Task.status == "open", Task.assignee_id == user.id)) or 0,
        "roles": access.ROLE_LABELS, "provider_access": access.mode(db), "restricted": access.restricted(db, user),
    }


class SettingsIn(BaseModel):
    ai_model: str | None = None
    mask_sensitive: bool | None = None
    require_mfa: bool | None = None
    company_name: str | None = None
    default_tin: str | None = None
    default_address: str | None = None
    inbox_enabled: bool | None = None
    provider_access: str | None = None
    ext_session_hours: int | None = None
    ext_idle_minutes: int | None = None


@router.patch("/settings")
def update_settings(body: SettingsIn, request: Request, db: Session = Depends(get_db), user: User = Depends(admin_user)):
    for k, v in body.model_dump(exclude_unset=True).items():
        if v is None or k not in DEFAULT_SETTINGS:
            continue
        if k == "require_mfa" and v is True and not user.mfa_enabled:
            raise HTTPException(400, "Turn on two-factor sign-in for your own account first (My account), so you are not locked out.")
        if k == "ai_model" and v not in AI_MODELS:
            raise HTTPException(400, "Unknown model")
        if k == "provider_access" and v not in access.MODES:
            raise HTTPException(400, "Choose all or assigned")
        if k == "ext_session_hours" and not 1 <= int(v) <= 12:
            raise HTTPException(400, "Extension sign-in length must be 1 to 12 hours")
        if k == "ext_idle_minutes" and not 5 <= int(v) <= 120:
            raise HTTPException(400, "Idle time must be 5 to 120 minutes")
        value = ("true" if v else "false") if isinstance(v, bool) else str(v).strip()
        set_setting(db, k, value)
        audit(db, user.name, f'Changed setting "{k}" to {value}', client_ip(request))
    db.commit()
    return all_settings(db)


@router.get("/users")
def users(db: Session = Depends(get_db), user: User = Depends(current_user)):
    return [{"id": u.id, "name": u.name, "email": u.email, "role": u.role, "mfa_enabled": u.mfa_enabled, "active": u.active, "must_change_password": u.must_change_password,
             "last_active": iso(u.last_active), "locked": bool(u.locked_until and (u.locked_until if u.locked_until.tzinfo else u.locked_until.replace(tzinfo=timezone.utc)) > datetime.now(timezone.utc))} for u in db.scalars(select(User).order_by(User.name))]


ROLES = access.ROLES  # viewer: can look, change nothing


class UserIn(BaseModel):
    name: str
    email: str
    role: str = "specialist"
    password: str


@router.post("/users")
def create_user(body: UserIn, request: Request, db: Session = Depends(get_db), user: User = Depends(admin_user)):
    email = body.email.strip().lower()
    if "@" not in email:
        raise HTTPException(400, "Enter a valid email")
    if db.scalar(select(User).where(func.lower(User.email) == email)):
        raise HTTPException(400, "A user with this email already exists")
    if len(body.password) < 10:
        raise HTTPException(400, "Temporary password needs at least 10 characters")
    u = User(name=body.name.strip(), email=email, role=body.role if body.role in ROLES else "specialist",
             password_hash=hash_password(body.password), must_change_password=True)
    db.add(u)
    audit(db, user.name, f"Added team member {u.name} ({u.role})", client_ip(request))
    db.commit()
    return {"ok": True}


class RoleIn(BaseModel):
    role: str


@router.post("/users/{uid}/role")
def set_role(uid: int, body: RoleIn, request: Request, db: Session = Depends(get_db), user: User = Depends(admin_user)):
    u = db.get(User, uid)
    if not u:
        raise HTTPException(404, "User not found")
    if body.role not in ROLES:
        raise HTTPException(400, "Choose super admin, manager, specialist or viewer")
    if u.id == user.id and body.role != "admin":
        raise HTTPException(400, "You cannot remove your own super admin rights")
    u.role = body.role
    audit(db, user.name, f"Changed {u.name} to {body.role}", client_ip(request))
    db.commit()
    return {"ok": True}


class TempPasswordIn(BaseModel):
    password: str


@router.post("/users/{uid}/temp-password")
def temp_password(uid: int, body: TempPasswordIn, request: Request, db: Session = Depends(get_db), user: User = Depends(admin_user)):
    """For someone who forgot their password: they sign in with this once, then must choose their own."""
    u = db.get(User, uid)
    if not u:
        raise HTTPException(404, "User not found")
    if len(body.password) < 10:
        raise HTTPException(400, "Temporary password needs at least 10 characters")
    u.password_hash, u.must_change_password, u.failed_logins, u.locked_until = hash_password(body.password), True, 0, None
    audit(db, user.name, f"Set a temporary password for {u.name}", client_ip(request))
    db.commit()
    return {"ok": True}


@router.post("/users/{uid}/toggle-active")
def toggle_user(uid: int, request: Request, db: Session = Depends(get_db), user: User = Depends(admin_user)):
    u = db.get(User, uid)
    if not u:
        raise HTTPException(404, "User not found")
    if u.id == user.id:
        raise HTTPException(400, "You cannot deactivate yourself")
    u.active = not u.active
    audit(db, user.name, f"{'Re-activated' if u.active else 'Deactivated'} {u.name}", client_ip(request))
    db.commit()
    return {"ok": True}


@router.post("/users/{uid}/reset-mfa")
def reset_mfa(uid: int, request: Request, db: Session = Depends(get_db), user: User = Depends(admin_user)):
    u = db.get(User, uid)
    if not u:
        raise HTTPException(404, "User not found")
    u.mfa_enabled, u.totp_secret_enc = False, None
    audit(db, user.name, f"Reset two-factor for {u.name}", client_ip(request))
    db.commit()
    return {"ok": True}


@router.post("/users/{uid}/unlock")
def unlock_user(uid: int, request: Request, db: Session = Depends(get_db), user: User = Depends(admin_user)):
    u = db.get(User, uid)
    if not u:
        raise HTTPException(404, "User not found")
    u.failed_logins, u.locked_until = 0, None
    audit(db, user.name, f"Unlocked sign-in for {u.name}", client_ip(request))
    db.commit()
    return {"ok": True}


class PlaybookIn(BaseModel):
    state: str = ""
    data: dict
    source: str = ""
    verified: bool = False


@router.get("/playbooks/{j}/states")
def playbook_states(j: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    if not 0 <= j < len(PAYERS):
        raise HTTPException(404, "Unknown payer")
    return playbooks.state_notes_for(db, j)


@router.put("/playbooks/{j}")
def edit_playbook(j: int, body: PlaybookIn, request: Request, db: Session = Depends(get_db), user: User = Depends(admin_user)):
    """Admins change payer requirements here. Marking it verified needs a source (website or phone call)."""
    if not 0 <= j < len(PAYERS):
        raise HTTPException(404, "Unknown payer")
    st = body.state.strip().upper()
    allowed = set(playbooks.TEXT_FIELDS + playbooks.LIST_FIELDS + ["followup_days"]) if not st else {"note"}
    data = {}
    for k, v in body.data.items():
        if k not in allowed:
            raise HTTPException(400, f"Unknown field: {k}")
        if k in playbooks.LIST_FIELDS:
            if not isinstance(v, list):
                raise HTTPException(400, f"{k} must be a list")
            v = [str(x).strip() for x in v if str(x).strip()]
        elif k == "followup_days":
            try:
                v = int(v)
            except (TypeError, ValueError):
                raise HTTPException(400, "Follow-up days must be a number")
            if not 1 <= v <= 120:
                raise HTTPException(400, "Follow-up days must be between 1 and 120")
        else:
            v = str(v).strip()
        data[k] = v
    if body.verified and not body.source.strip():
        raise HTTPException(400, "To mark it verified, write where you checked it (website address or who you called)")
    playbooks.save(db, j, st, data, body.source, body.verified, user.name)
    audit(db, user.name, f"Edited playbook for {PAYERS[j]}" + (f" ({st})" if st else "") + (" and marked it verified" if body.verified else ""), client_ip(request))
    db.commit()
    return playbooks.state_note_exact(db, j, st) if st else playbooks.one(db, j)


@router.get("/daily")
def daily_status(db: Session = Depends(get_db), user: User = Depends(current_user)):
    raw = get_setting(db, "last_daily_summary")
    return {"last_run": get_setting(db, "last_daily_run"), "summary": json.loads(raw) if raw else None}


@router.post("/daily/run")
def daily_run(request: Request, db: Session = Depends(get_db), user: User = Depends(admin_user)):
    from .. import jobs
    summary = jobs.run_daily(f"Daily check (run by {user.name})")
    audit(db, user.name, "Ran the daily check by hand", client_ip(request))
    db.commit()
    return summary


@router.get("/jobs")
def job_runs(db: Session = Depends(get_db), user: User = Depends(current_user)):
    from .. import jobs
    from ..models import JobRun
    rows = db.scalars(select(JobRun).order_by(JobRun.id.desc()).limit(30)).all()
    raw = get_setting(db, "last_weekly_report")
    return {"runs": [{"id": r.id, "job": r.job, "status": r.status, "attempts": r.attempts, "started_at": iso(r.started_at),
                      "finished_at": iso(r.finished_at), "summary": r.summary, "error": r.error, "by": r.started_by} for r in rows],
            "failures": jobs.failures(), "weekly": json.loads(raw) if raw else None}


@router.post("/jobs/weekly/run")
def weekly_run(request: Request, db: Session = Depends(get_db), user: User = Depends(admin_user)):
    from .. import jobs
    r = jobs.run_weekly(f"Weekly report (run by {user.name})")
    audit(db, user.name, "Ran the weekly report by hand", client_ip(request))
    db.commit()
    return r


@router.get("/audit")
def audit_log(limit: int = 100, db: Session = Depends(get_db), user: User = Depends(current_user)):
    rows = db.scalars(select(AuditLog).order_by(AuditLog.id.desc()).limit(min(limit, 500))).all()
    return [{"at": iso(a.at), "who": a.who, "action": a.action, "ip": a.ip} for a in rows]


@router.get("/ai-usage")
def ai_usage(db: Session = Depends(get_db), user: User = Depends(current_user)):
    rows = db.scalars(select(AIUsage).order_by(AIUsage.at)).all()
    months: dict[str, float] = defaultdict(float)
    purposes: dict[str, dict] = defaultdict(lambda: {"calls": 0, "cost": 0.0})
    for r in rows:
        at = r.at if r.at.tzinfo else r.at.replace(tzinfo=timezone.utc)
        months[at.strftime("%Y-%m")] += r.cost_usd
        purposes[r.purpose]["calls"] += 1
        purposes[r.purpose]["cost"] += r.cost_usd
    return {
        "total": sum(r.cost_usd for r in rows), "calls": len(rows),
        "months": [{"month": m, "cost": c} for m, c in sorted(months.items())][-12:],
        "purposes": [{"purpose": k, **v} for k, v in purposes.items()],
        "this_month": months.get(datetime.now(timezone.utc).strftime("%Y-%m"), 0.0),
    }


# ============ Email ============
class EmailIn(BaseModel):
    to: str
    subject: str
    body: str


@router.post("/email/send")
def send_email(body: EmailIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Send an email a person has reviewed in the app (renewal requests, CAQH reminders)."""
    try:
        rcpts = mailer.send_email(body.to, body.subject, body.body, get_setting(db, "company_name"))
    except mailer.MailError as err:
        raise HTTPException(502, str(err))
    to = ", ".join(rcpts)
    log(db, user.name, f"Emailed {to}: {body.subject.strip()}")
    audit(db, user.name, f"Sent email to {to}: {body.subject.strip()}", client_ip(request))
    db.commit()
    return {"ok": True, "to": rcpts}


class TestEmailIn(BaseModel):
    to: str = ""


@router.post("/email/test")
def test_email(body: TestEmailIn, request: Request, db: Session = Depends(get_db), user: User = Depends(admin_user)):
    to = body.to or mailer.email_from()
    try:
        rcpts = mailer.send_email(to, "CredFlow AI test email",
                                  f"This is a test from CredFlow AI, sent by {user.name}.\n\nIf you can read this, email sending works.",
                                  get_setting(db, "company_name"))
    except mailer.MailError as err:
        raise HTTPException(502, str(err))
    audit(db, user.name, f"Sent test email to {', '.join(rcpts)}", client_ip(request))
    db.commit()
    return {"ok": True, "to": rcpts}


# ============ Assistant ============
class AskIn(BaseModel):
    question: str
    history: list[dict] = []


@router.post("/assistant/ask")
def assistant_ask(body: AskIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    from .. import assistant
    if not body.question.strip():
        raise HTTPException(400, "Type a question")
    try:
        r = assistant.ask(db, body.question, body.history)
    except ai.AIError as e:
        raise HTTPException(502, str(e))
    audit(db, user.name, f"Asked the assistant: {body.question.strip()[:200]}", client_ip(request))
    db.commit()
    return r


class DraftIn(BaseModel):
    enrollment_ids: list[int]


@router.post("/assistant/draft-followups")
def assistant_draft(body: DraftIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """The person confirmed the assistant's suggestion: draft the follow-ups (they still wait for approval)."""
    from ..models import Enrollment
    from ..services import create_followup, enr_name, event, pending_followup
    done = []
    for e in db.scalars(select(Enrollment).where(Enrollment.id.in_(body.enrollment_ids))).all():
        if e.stage in (3, 4) and not pending_followup(e) and not e.provider.archived_at:
            e.stage = 4
            create_followup(db, e, user)
            event(db, e, "Follow-up email drafted from the assistant, waiting for approval", user.name)
            done.append(f"{e.provider.name}, {enr_name(e)}")
    if done:
        log(db, user.name, f"Drafted {len(done)} follow-up emails with the assistant", "/followups")
        audit(db, user.name, f"Drafted {len(done)} follow-ups with the assistant", client_ip(request))
    db.commit()
    return {"drafted": done}


# ============ Provider access ============
@router.get("/access")
def access_overview(db: Session = Depends(get_db), user: User = Depends(manager_user)):
    team = db.scalars(select(User).where(User.active.is_(True)).order_by(User.name)).all()
    rows = db.scalars(select(ProviderAssignment)).all()
    by_user: dict[int, list[int]] = defaultdict(list)
    for r in rows:
        by_user[r.user_id].append(r.provider_id)
    provs = db.scalars(select(Provider).where(Provider.archived_at.is_(None)).order_by(Provider.name)).all()
    return {"mode": access.mode(db), "roles": access.ROLE_LABELS,
            "users": [{"id": u.id, "name": u.name, "role": u.role, "sees_all": u.role in access.SEE_ALL_ROLES,
                       "provider_ids": sorted(by_user.get(u.id, []))} for u in team],
            "providers": [{"id": p.id, "name": p.name, "state": p.state, "specialty": p.specialty} for p in provs]}


class AssignIn(BaseModel):
    provider_ids: list[int]


@router.put("/users/{uid}/providers")
def set_user_providers(uid: int, body: AssignIn, request: Request, db: Session = Depends(get_db), user: User = Depends(manager_user)):
    """Replace the providers assigned to one team member."""
    u = db.get(User, uid)
    if not u:
        raise HTTPException(404, "User not found")
    valid = set(db.scalars(select(Provider.id).where(Provider.id.in_(body.provider_ids))))
    old = {r.provider_id: r for r in db.scalars(select(ProviderAssignment).where(ProviderAssignment.user_id == uid))}
    for pid in set(old) - valid:
        db.delete(old[pid])
    for pid in valid - set(old):
        db.add(ProviderAssignment(user_id=uid, provider_id=pid, assigned_by=user.name))
    audit(db, user.name, f"Set {u.name}'s providers: {len(valid)} assigned (+{len(valid - set(old))}, -{len(set(old) - valid)})", client_ip(request))
    db.commit()
    return {"ok": True, "provider_ids": sorted(valid)}
