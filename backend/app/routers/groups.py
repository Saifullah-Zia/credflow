import json
import re
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from .. import nppes
from ..db import get_db
from ..models import Group, User
from ..security import client_ip, current_user
from ..services import audit, iso, log

router = APIRouter(prefix="/api", tags=["groups"])


def group_out(g: Group) -> dict:
    return {
        "id": g.id, "name": g.name, "npi": g.npi, "tin": g.tin, "address": g.address, "state": g.state, "taxonomy": g.taxonomy,
        "npi_verified_at": iso(g.npi_verified_at), "npi_check": json.loads(g.npi_check) if g.npi_check else None,
        "providers": [{"id": p.id, "name": p.name, "npi": p.npi} for p in sorted(g.providers, key=lambda p: p.name) if not p.archived_at],
    }


def _group(db: Session, gid: int) -> Group:
    g = db.get(Group, gid, options=[selectinload(Group.providers)])
    if not g:
        raise HTTPException(404, "Group not found")
    return g


@router.get("/nppes/{npi}")
def nppes_lookup(npi: str, user: User = Depends(current_user)):
    """Look any NPI up in NPPES (used to fill forms)."""
    if not re.fullmatch(r"\d{10}", npi):
        raise HTTPException(400, "NPI must be 10 digits")
    try:
        reg = nppes.lookup(npi)
    except nppes.NppesError as e:
        raise HTTPException(502, str(e))
    if not reg:
        return {"found": False, "message": f"NPI {npi} is not in the NPPES registry."}
    return {"found": True, **reg}


@router.get("/groups")
def list_groups(db: Session = Depends(get_db), user: User = Depends(current_user)):
    return [group_out(g) for g in db.scalars(select(Group).options(selectinload(Group.providers)).order_by(Group.name))]


class GroupIn(BaseModel):
    name: str | None = None
    npi: str | None = None
    tin: str | None = None
    address: str | None = None
    state: str | None = None
    taxonomy: str | None = None


def _apply(g: Group, body: GroupIn) -> None:
    data = body.model_dump(exclude_unset=True)
    if data.get("npi") and not re.fullmatch(r"\d{10}", data["npi"].strip()):
        raise HTTPException(400, "Group NPI must be 10 digits")
    if data.get("tin") and len(re.sub(r"\D", "", data["tin"])) != 9:
        raise HTTPException(400, "Tax ID (TIN / EIN) must have 9 digits")
    for k in ["name", "npi", "tin", "address", "taxonomy"]:
        if data.get(k) is not None:
            setattr(g, k, data[k].strip())
    if data.get("state") is not None:
        g.state = data["state"].strip().upper()[:2]
    if "npi" in data:
        g.npi_verified_at, g.npi_check = None, None


@router.post("/groups")
def create_group(body: GroupIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    if not (body.name or "").strip():
        raise HTTPException(400, "Enter the group's legal name")
    if body.npi and db.scalar(select(Group).where(Group.npi == body.npi.strip())):
        raise HTTPException(400, "A group with this NPI already exists")
    g = Group(name=body.name.strip())
    _apply(g, body)
    db.add(g)
    db.flush()
    audit(db, user.name, f"Created group {g.name} (NPI {g.npi or 'not added'})", client_ip(request))
    log(db, user.name, f"Added group {g.name}", "/groups")
    db.commit()
    return group_out(_group(db, g.id))


@router.patch("/groups/{gid}")
def update_group(gid: int, body: GroupIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    g = _group(db, gid)
    _apply(g, body)
    audit(db, user.name, f"Updated group {g.name}: {', '.join(body.model_dump(exclude_unset=True))}", client_ip(request))
    db.commit()
    return group_out(_group(db, gid))


@router.delete("/groups/{gid}")
def delete_group(gid: int, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    g = _group(db, gid)
    live = [p for p in g.providers if not p.archived_at]
    if live:
        raise HTTPException(400, f"{len(live)} providers are in this group. Move them to another group first.")
    audit(db, user.name, f"Deleted group {g.name}", client_ip(request))
    db.delete(g)
    db.commit()
    return {"ok": True}


@router.post("/groups/{gid}/verify-npi")
def verify_group(gid: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    g = _group(db, gid)
    if not re.fullmatch(r"\d{10}", g.npi or ""):
        raise HTTPException(400, "This group has no valid 10-digit NPI")
    try:
        reg = nppes.lookup(g.npi)
    except nppes.NppesError as e:
        raise HTTPException(502, str(e))
    rows = nppes.group_rows(g, reg)
    rec = nppes.check_record(rows, reg)
    g.npi_check = json.dumps(rec)
    g.npi_verified_at = datetime.now(timezone.utc) if rec["result"] != "bad" else None
    log(db, user.name, f"Checked group NPI {g.npi} ({g.name}) in NPPES: {rec['result']}", "/groups")
    db.commit()
    return group_out(_group(db, gid))
