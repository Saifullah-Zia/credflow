"""Licenses, practice locations and document versions."""
import hashlib
import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import Document, License, Location, Provider
from .services import get_setting, iso, set_setting

LICENSE_KINDS = ["State license", "CDS registration", "DEA registration", "Board certification"]
NO_STATE_KINDS = ("DEA registration", "Board certification")
EDUCATION_KINDS = ["Medical school", "Undergraduate", "Internship", "Residency", "Fellowship", "Other training"]
CONTACT_KINDS = {"reference": "Professional reference", "practice": "Practice contact", "credentialing": "Credentialing contact"}
DOC_TO_LICENSE = {"State medical license": "State license", "State CDS registration": "CDS registration", "DEA certificate": "DEA registration",
                  "Board certification": "Board certification"}
LICENSE_STATUS = ["active", "pending", "expired", "inactive"]
STATE_RE = re.compile(r"^[A-Z]{2}$")


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def lic_out(x: License) -> dict:
    from .services import days_left
    return {"id": x.id, "kind": x.kind, "state": x.state, "number": x.number, "issued_on": iso(x.issued_on), "expires_on": iso(x.expires_on),
            "days_left": days_left(x.expires_on), "status": x.status, "is_primary": x.is_primary, "document_id": x.document_id,
            "verified_at": iso(x.verified_at), "verified_by": x.verified_by, "verify_note": x.verify_note, "source": x.source,
            "issuer": x.issuer, "specialty": x.specialty}


def loc_out(x: Location) -> dict:
    return {"id": x.id, "name": x.name, "kind": x.kind, "address": x.address, "state": x.state, "phone": x.phone, "fax": x.fax,
            "is_primary": x.is_primary, "accepting_new": x.accepting_new}


def _state_from(d: Document, p: Provider) -> str:
    try:
        import json
        st = (json.loads(d.extracted_json or "{}").get("issuing_state") or "").strip().upper()
    except ValueError:
        st = ""
    if STATE_RE.match(st):
        return st
    m = re.search(r"\b([A-Z]{2})\b", d.issuer or "")
    return m.group(1) if m and m.group(1) in _STATES else (p.state or "")


_STATES = set("AL AK AZ AR CA CO CT DC DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split())


def license_from_document(db: Session, p: Provider, d: Document) -> License | None:
    """A license-type upload adds or refreshes a license row. A verified row is never changed by a document."""
    kind = DOC_TO_LICENSE.get(d.doc_type)
    if not kind:
        return None
    state = "" if kind in NO_STATE_KINDS else _state_from(d, p)
    same = next((x for x in p.licenses if x.kind == kind and (x.number and x.number == d.number or (not x.number and x.state == state))), None)
    if same:
        if same.verified_at:
            return same  # verified: leave it for a person to update
        same.document_id, same.source = d.id, "document"
        if d.expires_on:
            same.expires_on = d.expires_on
        if d.number:
            same.number = d.number
        return same
    x = License(provider_id=p.id, kind=kind, state=state, number=d.number, expires_on=d.expires_on, document_id=d.id, source="document",
                is_primary=(kind == "State license" and not any(y.kind == "State license" for y in p.licenses)))
    p.licenses.append(x)
    return x


def backfill(db: Session) -> None:
    """One time: build license and location rows from what is already saved, so nobody types it again."""
    if get_setting(db, "backfill_records_v1") == "done":
        return
    for p in db.scalars(select(Provider)).all():
        if not p.licenses:
            for d in sorted(p.documents, key=lambda d: d.id):
                license_from_document(db, p, d)
                db.flush()
        if not p.locations and p.practice_address:
            p.locations.append(Location(name="Main practice", kind="practice", address=p.practice_address, state=p.state, phone=p.phone, is_primary=True))
    set_setting(db, "backfill_records_v1", "done")
    db.commit()


def doc_versions(db: Session, d: Document) -> list[Document]:
    """The document and every older version it replaced, newest first."""
    out, seen, cur = [], set(), d
    while cur and cur.id not in seen:
        out.append(cur)
        seen.add(cur.id)
        cur = db.get(Document, cur.replaces_id) if cur.replaces_id else None
    return out


def replace_candidates(p: Provider, d: Document) -> list[Document]:
    """Older current documents that this upload probably renews (same type, and same number when both have one)."""
    if d.doc_type in ("Other", "CV"):
        return [x for x in p.documents if x.id != d.id and x.doc_type == d.doc_type and d.doc_type == "CV"]
    return [x for x in p.documents if x.id != d.id and x.doc_type == d.doc_type
            and (not d.number or not x.number or x.number == d.number or d.doc_type in ("Malpractice COI", "CAQH attestation", "Board certification"))]


def name_mismatch(p: Provider, extracted_name: str) -> str:
    """Warn when the name read from a document does not look like the provider's name."""
    def words(s: str) -> set[str]:
        return {w for w in re.findall(r"[a-z]+", s.lower()) if len(w) > 1 and w not in {"dr", "md", "do", "np", "pa", "phd", "fnp", "pmhnp", "aprn", "rn", "bc", "jr", "sr", "ii", "iii"}}
    got, have = words(extracted_name or ""), words(p.name)
    if not got or not have:
        return ""
    last = sorted(have, key=len)[-1] if have else ""
    return "" if got & have and (last in got or len(got & have) >= 2) else f'Name on the document is "{extracted_name}", which does not match {p.name}. Check it is the right person.'


def edu_out(x) -> dict:
    return {"id": x.id, "kind": x.kind, "institution": x.institution, "program": x.program, "city": x.city, "state": x.state,
            "start": iso(x.start), "end": iso(x.end), "completed": x.completed}


def contact_out(x) -> dict:
    return {"id": x.id, "kind": x.kind, "name": x.name, "title": x.title, "organization": x.organization, "phone": x.phone,
            "fax": x.fax, "email": x.email, "address": x.address}
