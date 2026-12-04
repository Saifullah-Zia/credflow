"""The provider values the Chrome extension can fill, each with where it came from and how far it can be trusted.

trust:
  verified     checked by a person at the primary source (NPPES, state board, DEA lookup)
  entered      typed into the CredFlow profile by a team member, or read from a document a person corrected
  unconfirmed  read from an uploaded document by AI or demo extraction and not reviewed yet

Never included: SSN, date of birth, banking details. The Tax ID is "restricted": the value is only sent after the
employee confirms and their role allows it (see routers/extension.py reveal).
Missing values are returned as empty strings. Nothing is guessed.
"""
import re
from datetime import date

from sqlalchemy.orm import Session

from .models import Document, Provider
from .services import doc_of, get_setting, iso

# key: (label, group). The extension's matching rules use the same keys (extension/src/engine/catalog.ts).
CATALOG: dict[str, tuple[str, str]] = {
    "full_name": ("Full legal name", "Identity"), "first_name": ("First name", "Identity"), "middle_name": ("Middle name", "Identity"),
    "last_name": ("Last name", "Identity"), "suffix": ("Professional suffix", "Identity"),
    "npi": ("Individual NPI (Type 1)", "Identifiers"), "group_npi": ("Group NPI (Type 2)", "Identifiers"),
    "tin": ("Tax ID (TIN)", "Identifiers"), "taxonomy": ("Taxonomy code", "Identifiers"), "specialty": ("Specialty", "Identifiers"),
    "caqh_id": ("CAQH ProView ID", "Identifiers"), "medicare_ptan": ("Medicare PTAN", "Identifiers"), "medicaid_id": ("Medicaid provider ID", "Identifiers"),
    "email": ("Email", "Contact"), "phone": ("Phone", "Contact"), "fax": ("Fax", "Contact"),
    "practice_name": ("Practice or group name", "Practice address"), "practice_street": ("Practice street", "Practice address"),
    "practice_city": ("Practice city", "Practice address"), "practice_state": ("Practice state", "Practice address"),
    "practice_zip": ("Practice ZIP", "Practice address"), "practice_phone": ("Practice phone", "Practice address"),
    "practice_fax": ("Practice fax", "Practice address"),
    "mailing_street": ("Mailing street", "Mailing address"), "mailing_city": ("Mailing city", "Mailing address"),
    "mailing_state": ("Mailing state", "Mailing address"), "mailing_zip": ("Mailing ZIP", "Mailing address"),
    "billing_street": ("Billing street", "Billing address"), "billing_city": ("Billing city", "Billing address"),
    "billing_state": ("Billing state", "Billing address"), "billing_zip": ("Billing ZIP", "Billing address"),
    "license_number": ("State license number", "Licenses"), "license_state": ("License state", "Licenses"),
    "license_issued": ("License issue date", "Licenses"), "license_expiry": ("License expiration", "Licenses"),
    "dea_number": ("DEA number", "Licenses"), "dea_expiry": ("DEA expiration", "Licenses"),
    "cds_number": ("State CDS number", "Licenses"), "cds_expiry": ("CDS expiration", "Licenses"),
    "board_name": ("Certifying board", "Board certification"), "board_specialty": ("Board specialty", "Board certification"),
    "board_number": ("Board certificate number", "Board certification"), "board_expiry": ("Board certification expiration", "Board certification"),
    "school_name": ("Medical school", "Education"), "school_degree": ("Degree", "Education"), "school_grad": ("Graduation date", "Education"),
    "residency_name": ("Residency hospital", "Education"), "residency_program": ("Residency program", "Education"),
    "residency_start": ("Residency start", "Education"), "residency_end": ("Residency end", "Education"),
    "fellowship_name": ("Fellowship hospital", "Education"), "fellowship_program": ("Fellowship program", "Education"),
    "fellowship_start": ("Fellowship start", "Education"), "fellowship_end": ("Fellowship end", "Education"),
    "malpractice_carrier": ("Malpractice carrier", "Malpractice"), "malpractice_policy": ("Malpractice policy number", "Malpractice"),
    "malpractice_expiry": ("Malpractice expiration", "Malpractice"), "malpractice_limits": ("Coverage limits", "Malpractice"),
    "contact_name": ("Credentialing contact name", "Contacts"), "contact_phone": ("Credentialing contact phone", "Contacts"),
    "contact_email": ("Credentialing contact email", "Contacts"),
    "ref1_name": ("Reference 1 name", "References"), "ref1_phone": ("Reference 1 phone", "References"), "ref1_email": ("Reference 1 email", "References"),
    "ref2_name": ("Reference 2 name", "References"), "ref2_phone": ("Reference 2 phone", "References"), "ref2_email": ("Reference 2 email", "References"),
}
RESTRICTED = {"tin"}
NEVER = ("ssn", "dob", "bank", "routing", "account_number", "password")


def split_address(a: str) -> dict:
    """'1300 I ST NW STE 400E WASHINGTON, DC 20005-3318' -> street / city / state / zip (best effort; blank when unsure)."""
    a = " ".join((a or "").split())
    m = re.match(r"^(.*?),\s*([A-Za-z .'-]+?),\s*([A-Z]{2})\s+(\d{5})(?:-(\d{4}))?$", a) or \
        re.match(r"^(.*?)[,\s]+([A-Za-z .'-]+?),\s*([A-Z]{2})\s+(\d{5})(?:-(\d{4}))?$", a)
    if not m:
        return {"street": a, "city": "", "state": "", "zip": ""}
    z = m.group(4) + (f"-{m.group(5)}" if m.group(5) else "")
    return {"street": m.group(1).strip(" ,"), "city": m.group(2).strip(), "state": m.group(3), "zip": z}


def _doc_trust(d: Document | None) -> str:
    return "entered" if d is not None and d.extracted_by == "manual" else "unconfirmed"


def _date(v: date | None) -> str:
    return iso(v) or ""


def build(db: Session, p: Provider, state: str = "") -> dict[str, dict]:
    """Every catalog field for one provider. Values that are not on file come back empty, never guessed."""
    out: dict[str, dict] = {}

    def put(key: str, value, source: str, trust: str = "entered") -> None:
        v = "" if value is None else str(value).strip()
        if key in out and out[key]["value"]:
            return  # first (best) source wins
        out[key] = {"key": key, "label": CATALOG[key][0], "group": CATALOG[key][1], "value": v, "source": source if v else "",
                    "trust": trust if v else "", "restricted": key in RESTRICTED}

    g = p.group
    want = (state or p.state or "").upper()
    npi_ok = "verified" if p.npi_verified_at else "entered"
    name = re.sub(r"^(dr\.?|doctor)\s+", "", p.name.strip(), flags=re.I)
    name = re.sub(r",?\s+(md|do|np|pa|pa-c|phd|psyd|lcsw|dpm|dds|od)\.?$", "", name, flags=re.I)
    bits = name.split()
    put("full_name", name, "Profile", npi_ok)
    put("first_name", bits[0] if bits else "", "Profile", npi_ok)
    put("middle_name", " ".join(bits[1:-1]) if len(bits) > 2 else "", "Profile", npi_ok)
    put("last_name", bits[-1] if len(bits) > 1 else "", "Profile", npi_ok)
    put("suffix", p.suffix, "Profile")
    put("npi", p.npi, "NPPES checked" if p.npi_verified_at else "Profile", npi_ok)
    put("group_npi", g.npi if g else "", "Group", "verified" if g and g.npi_verified_at else "entered")
    put("tin", p.tin or (g.tin if g else "") or get_setting(db, "default_tin"), "Profile or group")
    tax = re.findall(r"\b\d{3}[0-9A-Z]{6}X\b", (g.taxonomy if g else "") or "")
    put("taxonomy", tax[0] if tax else "", "Group NPPES", "verified" if g and g.npi_verified_at else "entered")
    put("specialty", p.specialty, "Profile")
    put("caqh_id", p.caqh_id, "Profile")
    med = next((e for e in p.enrollments if e.payer == 0 and e.stage == 5 and e.payer_provider_id), None)
    put("medicare_ptan", med.payer_provider_id if med else "", "Approved Medicare enrollment")
    mcd = next((e for e in p.enrollments if e.payer == 1 and e.stage == 5 and e.payer_provider_id and (not want or e.state in ("", want))), None)
    put("medicaid_id", mcd.payer_provider_id if mcd else "", "Approved Medicaid enrollment")
    put("email", p.email, "Profile")
    put("phone", p.phone, "Profile")
    put("fax", p.fax, "Profile")

    def loc_of(kind: str):
        rows = [x for x in p.locations if x.kind == kind]
        return next((x for x in rows if x.is_primary), None) or (rows[0] if rows else None)

    prac = loc_of("practice")
    addr = split_address((prac.address if prac else "") or p.practice_address or (g.address if g else ""))
    src = "Primary location" if prac else ("Profile" if p.practice_address else "Group")
    put("practice_name", (prac.name if prac and prac.name else "") or (g.name if g else ""), "Location or group")
    for k in ("street", "city", "state", "zip"):
        put(f"practice_{k}", addr[k], src)
    put("practice_phone", (prac.phone if prac else "") or p.phone, "Primary location" if prac and prac.phone else "Profile")
    put("practice_fax", (prac.fax if prac else "") or p.fax, "Primary location" if prac and prac.fax else "Profile")
    for kind in ("mailing", "billing"):
        x = loc_of(kind)
        a = split_address(x.address if x else "")
        for k in ("street", "city", "state", "zip"):
            put(f"{kind}_{k}", a[k] if x else "", f"{kind.title()} address")

    lics = [x for x in p.licenses if x.kind == "State license" and x.status != "inactive"]
    lic = next((x for x in lics if x.state == want), None) or next((x for x in lics if x.is_primary), None)
    lt = "verified" if lic and lic.verified_at else "entered"
    put("license_number", lic.number if lic else "", f"License record ({lic.state})" if lic else "", lt)
    put("license_state", lic.state if lic else "", "License record", lt)
    put("license_issued", _date(lic.issued_on) if lic else "", "License record", lt)
    put("license_expiry", _date(lic.expires_on) if lic else "", "License record", lt)
    dea = next((x for x in p.licenses if x.kind == "DEA registration"), None)
    put("dea_number", dea.number if dea else "", "DEA record", "verified" if dea and dea.verified_at else "entered")
    put("dea_expiry", _date(dea.expires_on) if dea else "", "DEA record", "verified" if dea and dea.verified_at else "entered")
    cds = next((x for x in p.licenses if x.kind == "CDS registration" and x.state == want), None)
    put("cds_number", cds.number if cds else "", "CDS record", "verified" if cds and cds.verified_at else "entered")
    put("cds_expiry", _date(cds.expires_on) if cds else "", "CDS record", "verified" if cds and cds.verified_at else "entered")
    board = next((x for x in p.licenses if x.kind == "Board certification" and x.status != "inactive"), None)
    bt = "verified" if board and board.verified_at else "entered"
    put("board_name", board.issuer if board else "", "Board certification record", bt)
    put("board_specialty", board.specialty if board else "", "Board certification record", bt)
    put("board_number", board.number if board else "", "Board certification record", bt)
    put("board_expiry", _date(board.expires_on) if board else "", "Board certification record", bt)

    def edu(kind: str):
        rows = [x for x in p.education if x.kind == kind]
        return max(rows, key=lambda x: x.end or date.min) if rows else None

    sch = edu("Medical school")
    put("school_name", sch.institution if sch else "", "Education")
    put("school_degree", sch.program if sch else "", "Education")
    put("school_grad", _date(sch.end) if sch else "", "Education")
    for kind, key in (("Residency", "residency"), ("Fellowship", "fellowship")):
        x = edu(kind)
        put(f"{key}_name", x.institution if x else "", "Education")
        put(f"{key}_program", x.program if x else "", "Education")
        put(f"{key}_start", _date(x.start) if x else "", "Education")
        put(f"{key}_end", _date(x.end) if x else "", "Education")

    coi = doc_of(p, "Malpractice COI")
    ct = _doc_trust(coi)
    put("malpractice_carrier", coi.issuer if coi else "", "Malpractice COI", ct)
    put("malpractice_policy", coi.number if coi else "", "Malpractice COI", ct)
    put("malpractice_expiry", _date(coi.expires_on) if coi else "", "Malpractice COI", ct)
    put("malpractice_limits", coi.details if coi else "", "Malpractice COI", ct)

    cc = next((c for c in p.contacts if c.kind == "credentialing"), None)
    put("contact_name", cc.name if cc else "", "Credentialing contact")
    put("contact_phone", cc.phone if cc else "", "Credentialing contact")
    put("contact_email", cc.email if cc else "", "Credentialing contact")
    refs = [c for c in p.contacts if c.kind == "reference"]
    for i in (1, 2):
        r = refs[i - 1] if len(refs) >= i else None
        put(f"ref{i}_name", r.name if r else "", "Professional reference")
        put(f"ref{i}_phone", r.phone if r else "", "Professional reference")
        put(f"ref{i}_email", r.email if r else "", "Professional reference")

    for k in CATALOG:  # every key present, in catalog order
        if k not in out:
            put(k, "", "")
    return {k: out[k] for k in CATALOG}


def masked(fields: dict[str, dict]) -> dict[str, dict]:
    """Restricted values replaced by a mask until the employee confirms a reveal."""
    res = {}
    for k, f in fields.items():
        if f["restricted"] and f["value"]:
            digits = re.sub(r"\D", "", f["value"])
            res[k] = {**f, "value": "", "masked": f"•••••{digits[-4:]}" if digits else "•••••", "has_value": True}
        else:
            res[k] = {**f, "has_value": bool(f["value"])}
    return res
