"""Payer playbooks: the built-in starting text plus what admins changed in the app.

Built-in text was researched in late 2026 and is shown as "not verified" until someone on the team checks it
and records where it came from. Admin edits are stored in playbook_edits; nothing in the code has to change.
"""
import copy
import json
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import PlaybookEdit
from .payers import PAYER_INFO, PLAYBOOKS, STATE_NOTES
from .services import iso

TEXT_FIELDS = ["channel", "portal", "timeline", "followup", "recred", "contacts", "special", "specialty_notes"]
LIST_FIELDS = ["prereq", "forms", "docs", "steps"]
STALE_DAYS = 365  # verified information older than this shows as "check again"


def _edits(db: Session) -> dict[tuple[int, str], PlaybookEdit]:
    return {(x.payer, x.state): x for x in db.scalars(select(PlaybookEdit))}


def _verify_info(x: PlaybookEdit | None) -> dict:
    if not x or not x.verified_on:
        return {"verified": False, "verified_on": None, "verified_by": "", "source": x.source if x else "", "stale": False}
    return {"verified": True, "verified_on": iso(x.verified_on), "verified_by": x.verified_by, "source": x.source,
            "stale": (date.today() - x.verified_on).days > STALE_DAYS}


def current(db: Session) -> list[dict]:
    """All playbooks with admin edits applied."""
    edits = _edits(db)
    out = []
    for j, base in enumerate(PLAYBOOKS):
        pb = copy.deepcopy(base)
        pb.setdefault("contacts", "")
        pb.setdefault("special", "")
        pb.setdefault("specialty_notes", "")
        x = edits.get((j, ""))
        if x:
            data = json.loads(x.data or "{}")
            for k in TEXT_FIELDS + LIST_FIELDS:
                if k in data:
                    pb[k] = data[k]
            if isinstance(data.get("followup_days"), int):
                pb["followup_days"] = data["followup_days"]
        pb.update(_verify_info(x))
        pb["edited"] = bool(x)
        pb["updated_by"] = x.updated_by if x else ""
        pb["updated_at"] = iso(x.updated_at) if x else None
        out.append(pb)
    return out


def one(db: Session, j: int) -> dict:
    return current(db)[j]


def state_note(db: Session, state: str, payer: int) -> dict | None:
    """State-specific note for a payer: an admin's version first, then the built-in one."""
    edits = _edits(db)
    for st in [state or "", *PAYER_INFO[payer].get("states", [])]:
        if not st:
            continue
        x = edits.get((payer, st))
        if x:
            note = json.loads(x.data or "{}").get("note", "")
            if note:
                return {"state": st, "text": note, **_verify_info(x)}
        built = STATE_NOTES.get(st, {}).get(payer)
        if built:
            return {"state": st, "text": built, "verified": False, "verified_on": None, "verified_by": "", "source": "", "stale": False}
    return None


def state_notes_for(db: Session, payer: int) -> list[dict]:
    """Every state note for one payer (built-in and edited), for the playbook page."""
    states = {st for st, notes in STATE_NOTES.items() if payer in notes}
    states |= {st for (j, st) in _edits(db) if j == payer and st}
    return [n for st in sorted(states) if (n := state_note_exact(db, payer, st))]


def state_note_exact(db: Session, payer: int, st: str) -> dict | None:
    x = _edits(db).get((payer, st))
    if x and json.loads(x.data or "{}").get("note"):
        return {"state": st, "text": json.loads(x.data)["note"], **_verify_info(x)}
    built = STATE_NOTES.get(st, {}).get(payer)
    return {"state": st, "text": built, "verified": False, "verified_on": None, "verified_by": "", "source": "", "stale": False} if built else None


def save(db: Session, payer: int, state: str, data: dict, source: str, verified: bool, who: str) -> PlaybookEdit:
    x = db.scalar(select(PlaybookEdit).where(PlaybookEdit.payer == payer, PlaybookEdit.state == state))
    if not x:
        x = PlaybookEdit(payer=payer, state=state)
        db.add(x)
    old = json.loads(x.data or "{}")
    changed = any(old.get(k) != v for k, v in data.items())
    old.update(data)
    x.data, x.source, x.updated_by = json.dumps(old), source.strip()[:500], who
    if verified:
        x.verified_on, x.verified_by = date.today(), who
    elif changed:  # new text has not been checked with the payer yet
        x.verified_on, x.verified_by = None, ""
    return x
