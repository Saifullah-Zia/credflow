import json
import re
import uuid
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from .. import ai, credfile, nppes
from ..config import settings
from ..db import get_db
from ..models import Document, Enrollment, Group, Provider, User, WorkHistory
from ..payers import DISCLOSURES, DOC_TYPES, PAYERS, PLAYBOOKS
from ..security import client_ip, current_user, decrypt_bytes, decrypt_str, encrypt_bytes, encrypt_str
from ..services import (audit, days_left, doc_of, doc_out, enr_out, ensure_enrollments, event, get_setting, iso, log, parse_date,
                        provider_summary)

router = APIRouter(prefix="/api", tags=["providers"])
MAX_UPLOAD = 25 * 1024 * 1024


def _provider(db: Session, pid: int) -> Provider:
    p = db.get(Provider, pid, options=[selectinload(Provider.documents), selectinload(Provider.enrollments), selectinload(Provider.work_history)])
    if not p:
        raise HTTPException(404, "Provider not found")
    return p


def provider_detail(db: Session, p: Provider) -> dict:
    mask = get_setting(db, "mask_sensitive") == "true"
    dob = decrypt_str(p.dob_enc)
    return {
        **provider_summary(p),
        "email": p.email, "phone": p.phone, "caqh_id": p.caqh_id, "caqh_attest_due": iso(p.caqh_attest_due),
        "caqh_days_left": days_left(p.caqh_attest_due),
        "tin": p.tin, "practice_address": p.practice_address,
        "ssn_masked": f"•••-••-{p.ssn_last4}" if p.ssn_last4 else "",
        "dob_masked": (f"••/••/{dob[-4:]}" if mask else dob) if dob else "",
        "npi_verified_at": iso(p.npi_verified_at), "npi_verified_name": p.npi_verified_name,
        "npi_check": json.loads(p.npi_check) if p.npi_check else None,
        "group_id": p.group_id,
        "group": {"id": p.group.id, "name": p.group.name, "npi": p.group.npi, "tin": p.group.tin, "address": p.group.address,
                  "npi_verified_at": iso(p.group.npi_verified_at)} if p.group else None,
        "documents": [doc_out(d) for d in sorted(p.documents, key=lambda d: d.uploaded_at, reverse=True)],
        "archived_documents": [{**doc_out(d), "archived_at": iso(d.archived_at), "archived_by": d.archived_by}
                               for d in p.all_documents if d.archived_at],
        "archived_at": iso(p.archived_at),
        "work_history": [credfile.wh_out(w) for w in sorted(p.work_history, key=lambda w: w.start, reverse=True)],
        "work_gaps": credfile.work_gaps(p),
        "disclosures": credfile.disclosures_of(p),
        "license_verified": json.loads(p.license_verified) if p.license_verified else None,
        "checklist": (cl := credfile.checklist(p)), "file_summary": credfile.file_summary(cl),
        "enrollments": [enr_out(e) for e in sorted(p.enrollments, key=lambda e: e.payer)],
        "activity": [
            {"payer": PAYERS[e.payer], "text": ev.text, "who": ev.who, "at": iso(ev.at)}
            for e in p.enrollments for ev in e.events
        ],
    }


@router.get("/providers")
def list_providers(q: str = "", archived: bool = False, db: Session = Depends(get_db), user: User = Depends(current_user)):
    stmt = (select(Provider).options(selectinload(Provider.documents), selectinload(Provider.enrollments)).order_by(Provider.name)
            .where(Provider.archived_at.is_not(None) if archived else Provider.archived_at.is_(None)))
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Provider.name.ilike(like), Provider.specialty.ilike(like), Provider.npi.ilike(like), Provider.state.ilike(like)))
    return [provider_summary(p) for p in db.scalars(stmt)]


class ProviderIn(BaseModel):
    name: str | None = None
    specialty: str | None = None
    npi: str | None = None
    state: str | None = None
    email: str | None = None
    phone: str | None = None
    ssn: str | None = None
    dob: str | None = None
    caqh_id: str | None = None
    caqh_attest_due: str | None = None
    tin: str | None = None
    practice_address: str | None = None
    group_id: int | None = None  # 0 or null: no group (solo)


def _apply(p: Provider, body: ProviderIn, db: Session) -> None:
    data = body.model_dump(exclude_unset=True)
    if "group_id" in data:
        gid = data["group_id"] or None
        if gid and not db.get(Group, gid):
            raise HTTPException(400, "That group does not exist")
        if gid != p.group_id:
            p.group_id = gid
            p.npi_check, p.npi_verified_at = None, None
    if "npi" in data and data["npi"] and not re.fullmatch(r"\d{10}", data["npi"].strip()):
        raise HTTPException(400, "NPI must be 10 digits")
    if any(k in data and (data[k] or "").strip() != getattr(p, k) for k in ["name", "npi", "specialty", "state", "practice_address"]):
        p.npi_check, p.npi_verified_at = None, None  # details changed: check NPPES again
    for k in ["name", "specialty", "npi", "email", "phone", "caqh_id", "tin", "practice_address"]:
        if k in data and data[k] is not None:
            setattr(p, k, data[k].strip())
    if data.get("state") is not None:
        p.state = data["state"].strip().upper()[:2]
    if data.get("ssn"):
        digits = re.sub(r"\D", "", data["ssn"])
        if len(digits) != 9:
            raise HTTPException(400, "SSN must have 9 digits")
        p.ssn_enc, p.ssn_last4 = encrypt_str(digits), digits[-4:]
    if data.get("dob"):
        p.dob_enc = encrypt_str(data["dob"].strip())
    if "caqh_attest_due" in data:
        p.caqh_attest_due = parse_date(data["caqh_attest_due"])


@router.post("/providers")
def create_provider(body: ProviderIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    if not body.name or not body.name.strip():
        raise HTTPException(400, "Enter the provider's full legal name")
    p = Provider(name=body.name.strip())
    _apply(p, body, db)
    db.add(p)
    db.flush()
    audit(db, user.name, f"Created provider {p.name}", client_ip(request))
    log(db, user.name, f"Added provider {p.name}", f"/providers/{p.id}")
    db.commit()
    return provider_detail(db, _provider(db, p.id))


@router.get("/providers/{pid}")
def get_provider(pid: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    return provider_detail(db, _provider(db, pid))


@router.patch("/providers/{pid}")
def update_provider(pid: int, body: ProviderIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    p = _provider(db, pid)
    _apply(p, body, db)
    changed = ", ".join(body.model_dump(exclude_unset=True).keys())
    audit(db, user.name, f"Updated {p.name}: {changed}", client_ip(request))
    db.commit()
    return provider_detail(db, _provider(db, pid))


@router.delete("/providers/{pid}")
def delete_provider(pid: int, request: Request, discard: bool = False, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Archive the provider (hidden everywhere, nothing is lost; can be restored).
    discard=true removes a provider for good, but only an unfinished one from the Add provider wizard (no payers yet)."""
    p = _provider(db, pid)
    if discard:
        if p.enrollments:
            raise HTTPException(400, "This provider already has payers. Archive it instead.")
        for d in p.all_documents:
            if d.stored_name:
                (Path(settings.storage_dir) / d.stored_name).unlink(missing_ok=True)
        audit(db, user.name, f"Discarded unfinished new provider {p.name}", client_ip(request))
        db.delete(p)
        db.commit()
        return {"ok": True}
    p.archived_at = datetime.now(timezone.utc)
    for f in (f for e in p.enrollments for f in e.followups if f.status == "pending"):
        f.status, f.decided_by, f.decided_at = "discarded", user.name, datetime.now(timezone.utc)
    audit(db, user.name, f"Archived provider {p.name}", client_ip(request))
    log(db, user.name, f"Archived provider {p.name}", "/providers?archived=1")
    db.commit()
    return {"ok": True, "archived": True}


@router.post("/providers/{pid}/restore")
def restore_provider(pid: int, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    p = _provider(db, pid)
    p.archived_at = None
    audit(db, user.name, f"Restored provider {p.name} from the archive", client_ip(request))
    log(db, user.name, f"Restored provider {p.name}", f"/providers/{p.id}")
    db.commit()
    return {"ok": True}


@router.post("/providers/{pid}/reveal")
def reveal(pid: int, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    p = _provider(db, pid)
    audit(db, user.name, f"Revealed SSN/DOB for {p.name}", client_ip(request))
    db.commit()
    ssn = decrypt_str(p.ssn_enc)
    return {"ssn": f"{ssn[:3]}-{ssn[3:5]}-{ssn[5:]}" if len(ssn) == 9 else ssn, "dob": decrypt_str(p.dob_enc)}


@router.post("/providers/{pid}/verify-npi")
def verify_npi(pid: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Check the provider's NPI, and the group's NPI, against the public CMS NPPES registry."""
    p = _provider(db, pid)
    if not re.fullmatch(r"\d{10}", p.npi or ""):
        raise HTTPException(400, "This provider has no valid 10-digit NPI")
    try:
        reg = nppes.lookup(p.npi)
        g = p.group
        greg = nppes.lookup(g.npi) if g and re.fullmatch(r"\d{10}", g.npi or "") else None
    except nppes.NppesError as e:
        raise HTTPException(502, str(e))
    rows = nppes.provider_checks(p, reg, g, greg, doc_of(p, "State medical license"), get_setting(db, "default_address"))
    rec = nppes.check_record(rows, reg)
    rec["group_registry"] = greg
    p.npi_check = json.dumps(rec)
    ok = rec["result"] != "bad"
    p.npi_verified_at = datetime.now(timezone.utc) if ok else None
    p.npi_verified_name = reg["name"] if reg else ""
    if g and greg:
        g.npi_check = json.dumps(nppes.check_record(nppes.group_rows(g, greg), greg))
        g.npi_verified_at = datetime.now(timezone.utc) if nppes.summary(nppes.group_rows(g, greg)) != "bad" else None
    issues = sum(1 for r in rows if r["status"] in ("bad", "warn"))
    log(db, user.name, f"Checked NPI {p.npi} for {p.name} in NPPES: " + ("no issues" if not issues else f"{issues} to review"), f"/providers/{p.id}")
    db.commit()
    msg = (f"NPI {p.npi} is not in the NPPES registry." if not reg else
           "NPPES matches the profile." if rec["result"] == "ok" else f"NPPES found: {issues} item{'s' if issues != 1 else ''} to review below.")
    return {"found": bool(reg), "result": rec["result"], "message": msg, "check": rec}


# ============ Work history, disclosures, license board check ============
class WorkIn(BaseModel):
    kind: str = "job"
    organization: str = ""
    role: str = ""
    location: str = ""
    start: str
    end: str = ""
    note: str = ""


def _work_apply(w: WorkHistory, body: WorkIn) -> None:
    if body.kind not in ("job", "gap"):
        raise HTTPException(400, "kind must be job or gap")
    if not re.fullmatch(r"\d{4}-\d{2}", body.start or "") or (body.end and not re.fullmatch(r"\d{4}-\d{2}", body.end)):
        raise HTTPException(400, "Use month and year for the dates")
    if body.kind == "job" and not body.organization.strip():
        raise HTTPException(400, "Enter the employer or practice name")
    if body.kind == "gap" and not body.note.strip():
        raise HTTPException(400, "Explain the gap (for example: parental leave, relocation, board exam preparation)")
    w.kind, w.organization, w.role, w.location, w.note = body.kind, body.organization.strip(), body.role.strip(), body.location.strip(), body.note.strip()
    w.start = credfile.month_start(body.start)
    w.end = credfile.month_end(body.end) if body.end else None
    if w.end and w.end < w.start:
        raise HTTPException(400, "The end month is before the start month")


@router.post("/providers/{pid}/work-history")
def add_work(pid: int, body: WorkIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    p = _provider(db, pid)
    w = WorkHistory(provider_id=p.id)
    _work_apply(w, body)
    p.work_history.append(w)  # keep the loaded collection current (sessions do not expire on commit)
    log(db, user.name, f"Added {'work history' if w.kind == 'job' else 'gap explanation'} for {p.name}", f"/providers/{p.id}?tab=history")
    db.commit()
    return provider_detail(db, _provider(db, pid))


@router.patch("/work-history/{wid}")
def edit_work(wid: int, body: WorkIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    w = db.get(WorkHistory, wid)
    if not w:
        raise HTTPException(404, "Entry not found")
    _work_apply(w, body)
    db.commit()
    return provider_detail(db, _provider(db, w.provider_id))


@router.delete("/work-history/{wid}")
def delete_work(wid: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    w = db.get(WorkHistory, wid)
    if not w:
        raise HTTPException(404, "Entry not found")
    pid = w.provider_id
    db.delete(w)
    db.commit()
    return provider_detail(db, _provider(db, pid))


class DisclosuresIn(BaseModel):
    prescribes: bool | None = None
    answers: dict[str, dict] = {}
    confirm: bool = False


@router.put("/providers/{pid}/disclosures")
def save_disclosures(pid: int, body: DisclosuresIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    p = _provider(db, pid)
    keys = {k for k, _ in DISCLOSURES}
    answers = {}
    for k, v in body.answers.items():
        if k in keys and v.get("answer") in ("yes", "no", ""):
            answers[k] = {"answer": v.get("answer", ""), "explanation": str(v.get("explanation", ""))[:4000]}
    d = credfile.disclosures_of(p)
    d.update(prescribes=body.prescribes, answers=answers)
    if body.confirm:
        if any(answers.get(k, {}).get("answer") not in ("yes", "no") for k in keys):
            raise HTTPException(400, "Answer every question before confirming")
        d.update(attested_by=user.name, attested_on=date.today().isoformat())
    p.disclosures = json.dumps(d)
    audit(db, user.name, f"Updated disclosure answers for {p.name}" + (" (confirmed)" if body.confirm else ""), client_ip(request))
    db.commit()
    return provider_detail(db, _provider(db, pid))


class LicenseCheckIn(BaseModel):
    result: str  # active | problem
    result_text: str = ""


@router.post("/providers/{pid}/license-verified")
def license_verified(pid: int, body: LicenseCheckIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Record a manual primary-source check of the license on the state board website."""
    p = _provider(db, pid)
    lic = doc_of(p, "State medical license")
    if not lic:
        raise HTTPException(400, "Upload the state license first")
    if body.result not in ("active", "problem"):
        raise HTTPException(400, "result must be active or problem")
    if body.result == "problem" and not body.result_text.strip():
        raise HTTPException(400, "Describe what the state board shows")
    p.license_verified = json.dumps({"by": user.name, "on": date.today().isoformat(), "number": lic.number,
                                     "result": body.result, "result_text": body.result_text.strip()})
    log(db, user.name, f"Checked {p.name}'s license {lic.number} on the state board: "
        + ("active, unrestricted" if body.result == "active" else body.result_text.strip()), f"/providers/{p.id}")
    audit(db, user.name, f"Recorded state board license check for {p.name}", client_ip(request))
    db.commit()
    return provider_detail(db, _provider(db, pid))


class PayerIn(BaseModel):
    payer: int
    status: str = "authorized"  # not_authorized | requested | authorized
    state: str = ""


CAQH_WORDS = {"not_authorized": "not authorized", "requested": "asked to authorize", "authorized": "authorized"}


@router.post("/providers/{pid}/caqh-auth")
def caqh_authorize(pid: int, body: PayerIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    p = _provider(db, pid)
    e = next((e for e in p.enrollments if e.payer == body.payer and e.state == body.state.upper()), None)
    if not e:
        raise HTTPException(404, "Enrollment not found")
    if body.status not in CAQH_WORDS:
        raise HTTPException(400, "Unknown CAQH status")
    e.caqh_status, e.caqh_authorized = body.status, body.status == "authorized"
    event(db, e, f"CAQH: {PAYERS[e.payer]} marked as {CAQH_WORDS[body.status]} to view the profile", user.name)
    log(db, user.name, f"CAQH access for {PAYERS[e.payer]} ({p.name}): {CAQH_WORDS[body.status]}", f"/providers/{p.id}")
    db.commit()
    return {"ok": True}


@router.post("/providers/{pid}/caqh-attest-request")
def caqh_attest_request(pid: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    p = _provider(db, pid)
    log(db, user.name, f"Asked {p.name} to re-attest CAQH", f"/providers/{p.id}")
    db.commit()
    return {"ok": True, "email": p.email}


class InitIn(BaseModel):
    payers: list[int]
    prefill: bool = True


@router.post("/providers/{pid}/enrollments/init")
def init_enrollments(pid: int, body: InitIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Wizard last step: mark chosen payers and optionally pre-fill their applications."""
    p = _provider(db, pid)
    ensure_enrollments(db, p, body.payers)
    n = 0
    for e in p.enrollments:
        if e.payer in body.payers:
            if body.prefill and e.stage == 0:
                e.stage = 1
                event(db, e, f"AI pre-filled {PAYERS[e.payer]} application from master profile", "AI")
                n += 1
    if n:
        log(db, "AI", f"Pre-filled {n} applications for {p.name}", f"/providers/{p.id}")
    db.commit()
    return {"prefilled": n}


class PayersIn(BaseModel):
    payers: list[int]


@router.put("/providers/{pid}/payers")
def set_payers(pid: int, body: PayersIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Choose which payers this provider is enrolled with. Payers with work already done are never removed."""
    p = _provider(db, pid)
    want = {j for j in body.payers if 0 <= j < len(PAYERS)}
    have = {e.payer for e in p.enrollments if not e.state}
    kept = []
    for e in list(p.enrollments):
        if e.state:
            continue  # extra-state enrollments are added and removed on their own
        if e.payer not in want:
            if e.stage >= 2 or e.denied or e.payer_provider_id:
                kept.append(PAYERS[e.payer])
            else:
                p.enrollments.remove(e)
    ensure_enrollments(db, p, sorted(want - have))
    added = [PAYERS[j] for j in sorted(want - have)]
    removed = [PAYERS[j] for j in sorted(have - want) if PAYERS[j] not in kept]
    if added or removed:
        msg = "; ".join(x for x in [f"added {', '.join(added)}" if added else "", f"removed {', '.join(removed)}" if removed else ""] if x)
        log(db, user.name, f"Payers for {p.name}: {msg}", f"/providers/{p.id}")
        audit(db, user.name, f"Changed payers for {p.name}: {msg}", client_ip(request))
    db.commit()
    return {"added": added, "removed": removed, "kept": kept}


class ExtraIn(BaseModel):
    payer: int
    state: str


@router.post("/providers/{pid}/enrollments/extra")
def add_extra_state(pid: int, body: ExtraIn, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Enroll the provider with a payer in one more state, e.g. Medicare in Virginia as well as Maryland."""
    p = _provider(db, pid)
    st = body.state.strip().upper()
    if not re.fullmatch(r"[A-Z]{2}", st):
        raise HTTPException(400, "Enter the 2 letter state, for example VA")
    if not 0 <= body.payer < len(PAYERS):
        raise HTTPException(400, "Unknown payer")
    if st == (p.state or "").upper():
        raise HTTPException(400, f"{st} is the provider's practice state. Add {PAYERS[body.payer]} with Add or remove payers instead.")
    if any(e.payer == body.payer and e.state == st for e in p.enrollments):
        raise HTTPException(400, f"{PAYERS[body.payer]} in {st} is already on this provider")
    e = Enrollment(payer=body.payer, state=st, stage=0)
    p.enrollments.append(e)
    db.flush()
    event(db, e, f"Added {PAYERS[body.payer]} enrollment for {st}", user.name)
    log(db, user.name, f"Added {PAYERS[body.payer]} ({st}) for {p.name}", f"/enrollments/{p.id}/{body.payer}?state={st}")
    audit(db, user.name, f"Added {PAYERS[body.payer]} ({st}) enrollment for {p.name}", client_ip(request))
    db.commit()
    return {"ok": True, "href": f"/enrollments/{p.id}/{body.payer}?state={st}"}


@router.delete("/providers/{pid}/enrollments/extra")
def remove_extra_state(pid: int, payer: int, state: str, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    p = _provider(db, pid)
    e = next((e for e in p.enrollments if e.payer == payer and e.state == state.upper() and e.state), None)
    if not e:
        raise HTTPException(404, "Enrollment not found")
    if e.stage >= 2 or e.denied or e.payer_provider_id:
        raise HTTPException(400, "Work has started on this enrollment, so it is kept.")
    p.enrollments.remove(e)
    audit(db, user.name, f"Removed {PAYERS[payer]} ({e.state}) enrollment for {p.name}", client_ip(request))
    db.commit()
    return {"ok": True}


# ============ Documents ============

def _sniff(data: bytes) -> str:
    """The real file type from its first bytes, so a renamed file cannot pass as a PDF or image."""
    if data[:5] == b"%PDF-":
        return "application/pdf"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return ""


@router.post("/providers/{pid}/documents")
async def upload_document(pid: int, request: Request, file: UploadFile = File(...), doc_type: str = Form(""),
                          db: Session = Depends(get_db), user: User = Depends(current_user)):
    p = _provider(db, pid)
    data = await file.read()
    if len(data) > MAX_UPLOAD:
        raise HTTPException(400, "File is larger than 25 MB")
    if not data:
        raise HTTPException(400, "The file is empty")
    ctype = _sniff(data)
    if not ctype:
        raise HTTPException(400, f"{file.filename or 'This file'} is not a real PDF or image (PNG, JPG, GIF, WEBP). Save it as PDF and try again.")
    try:
        fields, by = ai.extract_document(db, get_setting(db, "ai_model"), data, ctype, file.filename or "upload")
    except ai.AIError as e:
        fields, by = {"doc_type": doc_type or "Other", "notes": f"AI could not read this file: {e}", "uncertain_fields": []}, "failed"

    stored = f"{uuid.uuid4().hex}.bin"
    (Path(settings.storage_dir) / stored).write_bytes(encrypt_bytes(data))
    dtype = doc_type if doc_type in DOC_TYPES else fields.get("doc_type") or "Other"
    d = Document(provider_id=p.id, doc_type=dtype, filename=file.filename or "upload", content_type=ctype, stored_name=stored,
                 number=fields.get("document_number", ""), expires_on=parse_date(fields.get("expiry_date")),
                 extracted_json=json.dumps(fields), extracted_by=by,
                 issuer=(fields.get("issuer") or "")[:255], details=(fields.get("coverage_limits") or "")[:500])
    db.add(d)
    if dtype == "CAQH attestation" and d.expires_on:
        p.caqh_attest_due = d.expires_on
    who = "AI" if by not in ("demo", "failed") else user.name
    log(db, who, f"Read {dtype} for {p.name}" + (" (demo mode)" if by == "demo" else ""), f"/providers/{p.id}")
    audit(db, user.name, f"Uploaded {file.filename} for {p.name}", client_ip(request))
    db.commit()
    return doc_out(d)


class DocIn(BaseModel):
    doc_type: str | None = None
    number: str | None = None
    expires_on: str | None = None
    issuer: str | None = None
    details: str | None = None


@router.patch("/documents/{did}")
def update_document(did: int, body: DocIn, db: Session = Depends(get_db), user: User = Depends(current_user)):
    d = db.get(Document, did)
    if not d:
        raise HTTPException(404, "Document not found")
    data = body.model_dump(exclude_unset=True)
    if data.get("doc_type") in DOC_TYPES:
        d.doc_type = data["doc_type"]
    for k in ("number", "issuer", "details"):
        if data.get(k) is not None:
            setattr(d, k, data[k].strip())
    if "expires_on" in data:
        old = d.expires_on
        d.expires_on = parse_date(data["expires_on"])
        if d.expires_on and old and d.expires_on > old:
            d.renewal_requested = False
        if d.doc_type == "CAQH attestation":
            d.provider.caqh_attest_due = d.expires_on
    db.commit()
    return doc_out(d)


@router.delete("/documents/{did}")
def delete_document(did: int, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    """Archive the document: it leaves the provider's file and checks, but the file is kept and can be restored."""
    d = db.get(Document, did)
    if not d:
        raise HTTPException(404, "Document not found")
    d.archived_at, d.archived_by = datetime.now(timezone.utc), user.name
    audit(db, user.name, f"Archived {d.doc_type} ({d.filename}) for {d.provider.name}", client_ip(request))
    db.commit()
    return {"ok": True}


@router.post("/documents/{did}/restore")
def restore_document(did: int, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    d = db.get(Document, did)
    if not d:
        raise HTTPException(404, "Document not found")
    d.archived_at, d.archived_by = None, ""
    audit(db, user.name, f"Restored {d.doc_type} ({d.filename}) for {d.provider.name}", client_ip(request))
    db.commit()
    return {"ok": True}


@router.get("/documents/{did}/file")
def download_document(did: int, request: Request, db: Session = Depends(get_db), user: User = Depends(current_user)):
    d = db.get(Document, did)
    if not d or not d.stored_name:
        raise HTTPException(404, "No file stored for this document")
    path = Path(settings.storage_dir) / d.stored_name
    if not path.exists():
        raise HTTPException(404, "File is missing from storage")
    audit(db, user.name, f"Opened {d.filename} for {d.provider.name}", client_ip(request))
    db.commit()
    safe = re.sub(r'[^\w.\- ]', "_", d.filename)
    return Response(decrypt_bytes(path.read_bytes()), media_type=d.content_type or "application/octet-stream",
                    headers={"Content-Disposition": f'inline; filename="{safe}"'})


@router.get("/documents")
def list_documents(provider_id: int | None = None, db: Session = Depends(get_db), user: User = Depends(current_user)):
    stmt = (select(Document).join(Provider).options(selectinload(Document.provider)).order_by(Document.provider_id, Document.doc_type)
            .where(Document.archived_at.is_(None), Provider.archived_at.is_(None)))
    if provider_id:
        stmt = stmt.where(Document.provider_id == provider_id)
    return [{**doc_out(d), "provider_name": d.provider.name} for d in db.scalars(stmt)]


@router.get("/expirables")
def expirables(within: int = 120, db: Session = Depends(get_db), user: User = Depends(current_user)):
    limit = date.today() + timedelta(days=within)
    stmt = (select(Document).join(Provider).options(selectinload(Document.provider))
            .where(Document.expires_on.is_not(None), Document.expires_on <= limit, Document.archived_at.is_(None), Provider.archived_at.is_(None))
            .order_by(Document.expires_on))
    return [{**doc_out(d), "provider_name": d.provider.name, "provider_email": d.provider.email} for d in db.scalars(stmt)]


@router.post("/documents/{did}/request-renewal")
def request_renewal(did: int, db: Session = Depends(get_db), user: User = Depends(current_user)):
    d = db.get(Document, did)
    if not d:
        raise HTTPException(404, "Document not found")
    d.renewal_requested = True
    log(db, user.name, f"Requested renewed {d.doc_type} from {d.provider.name}", f"/providers/{d.provider_id}")
    db.commit()
    return {"ok": True, "email": d.provider.email}


@router.post("/expirables/request-all")
def request_all(within: int = 120, db: Session = Depends(get_db), user: User = Depends(current_user)):
    limit = date.today() + timedelta(days=within)
    docs = db.scalars(select(Document).join(Provider).where(Document.expires_on.is_not(None), Document.expires_on <= limit,
                                             Document.renewal_requested.is_(False), Document.archived_at.is_(None),
                                             Provider.archived_at.is_(None))).all()
    for d in docs:
        d.renewal_requested = True
    if docs:
        log(db, user.name, f"Requested {len(docs)} document renewals")
    db.commit()
    return {"count": len(docs)}
