"""Team tasks: work given to a person, added by hand or from a dashboard item."""
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..db import get_db
from ..models import Provider, Task, User
from ..security import client_ip, current_user
from ..services import audit, iso, log, parse_date

router = APIRouter(prefix="/api", tags=["tasks"])


def task_out(t: Task) -> dict:
    return {
        "id": t.id, "title": t.title, "note": t.note, "link": t.link, "status": t.status, "source_key": t.source_key,
        "provider_id": t.provider_id, "provider_name": t.provider.name if t.provider else "",
        "assignee_id": t.assignee_id, "assignee_name": t.assignee.name if t.assignee else "",
        "due_on": iso(t.due_on), "created_by": t.created_by, "created_at": iso(t.created_at),
        "done_by": t.done_by, "done_at": iso(t.done_at),
    }


def _user(db: Session, uid: int | None) -> User | None:
    if uid is None:
        return None
    u = db.get(User, uid)
    if not u or not u.active:
        raise HTTPException(400, "Pick an active team member")
    return u


@router.get("/tasks")
def list_tasks(view: str = "mine", db: Session = Depends(get_db), user: User = Depends(current_user)):
    """view: mine (open, given to me) | open (everyone's open tasks) | done (finished in the last 200)."""
    q = select(Task).options(selectinload(Task.provider), selectinload(Task.assignee))
    if view == "done":
        q = q.where(Task.status == "done").order_by(Task.done_at.desc()).limit(200)
    else:
        q = q.where(Task.status == "open")
        if view == "mine":
            q = q.where(Task.assignee_id == user.id)
        q = q.order_by(Task.due_on.is_(None), Task.due_on, Task.id)
    return [task_out(t) for t in db.scalars(q)]


@router.get("/tasks/keys")
def open_keys(db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Dashboard items that already have an open task, with who has them."""
    rows = db.scalars(select(Task).options(selectinload(Task.assignee)).where(Task.status == "open", Task.source_key != "")).all()
    return {t.source_key: (t.assignee.name if t.assignee else "Nobody yet") for t in rows}


class TaskIn(BaseModel):
    title: str
    note: str = ""
    link: str = ""
    provider_id: int | None = None
    assignee_id: int | None = None
    due_on: str = ""
    source_key: str = ""


@router.post("/tasks")
def create_task(body: TaskIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    title = body.title.strip()
    if not title:
        raise HTTPException(400, "Write what needs to be done")
    if body.source_key:
        old = db.scalar(select(Task).where(Task.status == "open", Task.source_key == body.source_key))
        if old:
            raise HTTPException(400, f"This item is already a task for {old.assignee.name if old.assignee else 'nobody yet'}")
    if body.provider_id is not None and not db.get(Provider, body.provider_id):
        raise HTTPException(400, "Provider not found")
    who = _user(db, body.assignee_id if body.assignee_id is not None else user.id)
    t = Task(title=title[:255], note=body.note.strip(), link=body.link[:255], provider_id=body.provider_id,
             assignee_id=who.id if who else None, due_on=parse_date(body.due_on), source_key=body.source_key[:160],
             created_by=user.name)
    db.add(t)
    log(db, user.name, f"Gave a task to {who.name if who else 'nobody'}: {t.title}", "/tasks")
    audit(db, user.name, f"Created task: {t.title}", client_ip(request))
    db.commit()
    db.refresh(t)
    return task_out(t)


class TaskEdit(BaseModel):
    title: str | None = None
    note: str | None = None
    assignee_id: int | None = None
    due_on: str | None = None
    status: str | None = None


def _apply(db: Session, t: Task, body: TaskEdit, user: User, fields: set[str]) -> None:
    if body.title is not None and body.title.strip():
        t.title = body.title.strip()[:255]
    if body.note is not None:
        t.note = body.note.strip()
    if "assignee_id" in fields:
        u = _user(db, body.assignee_id)
        t.assignee_id = u.id if u else None
    if body.due_on is not None:
        t.due_on = parse_date(body.due_on)
    if body.status in ("open", "done") and body.status != t.status:
        t.status = body.status
        if body.status == "done":
            t.done_by, t.done_at = user.name, datetime.now(timezone.utc)
        else:
            t.done_by, t.done_at = "", None


@router.patch("/tasks/{tid}")
def edit_task(tid: int, body: TaskEdit, db: Session = Depends(get_db), user: User = Depends(current_user)):
    t = db.get(Task, tid)
    if not t:
        raise HTTPException(404, "Task not found")
    _apply(db, t, body, user, body.model_fields_set)
    if body.status == "done":
        log(db, user.name, f"Finished task: {t.title}", "/tasks")
    db.commit()
    db.refresh(t)
    return task_out(t)


class BulkIn(TaskEdit):
    ids: list[int]


@router.post("/tasks/bulk")
def bulk_tasks(body: BulkIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    rows = db.scalars(select(Task).where(Task.id.in_(body.ids))).all()
    fields = body.model_fields_set - {"ids"}
    for t in rows:
        _apply(db, t, body, user, fields)
    db.commit()
    return {"ok": True, "changed": len(rows)}


@router.delete("/tasks/{tid}")
def delete_task(tid: int, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    t = db.get(Task, tid)
    if not t:
        raise HTTPException(404, "Task not found")
    audit(db, user.name, f"Removed task: {t.title}", client_ip(request))
    db.delete(t)
    db.commit()
    return {"ok": True}
