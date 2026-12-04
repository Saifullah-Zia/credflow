"""NPPES NPI Registry lookups (public CMS API, no key) and comparison with our records.

NPPES does not record which group an individual provider belongs to: that link is made in each
payer enrollment (Medicare: reassignment of benefits in PECOS). What we can check is that both
NPIs are the right type and active, and that names, specialty, state and addresses agree,
because payers compare applications against NPPES.
"""
import re
from datetime import datetime, timezone

import httpx

API = "https://npiregistry.cms.hhs.gov/api/"

# Credential words that appear in names ("Jane Doe DNP, APRN") but not in NPPES first/last name.
CREDENTIALS = {
    "dr", "md", "do", "dnp", "aprn", "np", "fnp", "pmhnp", "bc", "pmhnp-bc", "fnp-bc", "fnp-c", "agnp", "agpcnp", "crna", "cnm",
    "pa", "pa-c", "phd", "psyd", "rn", "bsn", "msn", "lcsw", "lpc", "lmft", "lmhc", "dds", "dmd", "od", "dpm", "dc", "pt", "dpt",
    "ot", "slp", "rd", "mph", "mba", "facp", "jr", "sr", "ii", "iii",
}
COMPANY_WORDS = {"llc", "pllc", "inc", "pc", "pa", "ltd", "corp", "corporation", "co", "company", "the", "lp", "llp"}


class NppesError(Exception):
    pass


def lookup(npi: str) -> dict | None:
    """Return the normalized NPPES record, or None if the NPI is not registered."""
    try:
        r = httpx.get(API, params={"version": "2.1", "number": npi}, timeout=15)
        r.raise_for_status()
        results = r.json().get("results") or []
    except (httpx.HTTPError, ValueError):
        raise NppesError("Could not reach the NPPES registry. Try again later.") from None
    return normalize(results[0]) if results else None


def _addr(a: dict) -> dict:
    z = (a.get("postal_code") or "")
    return {
        "line1": a.get("address_1", ""), "line2": a.get("address_2", ""), "city": a.get("city", ""), "state": a.get("state", ""),
        "zip": z[:5] + ("-" + z[5:] if len(z) > 5 else ""), "phone": a.get("telephone_number", ""),
        "text": ", ".join(x for x in [" ".join(x for x in [a.get("address_1", ""), a.get("address_2", "")] if x),
                                      f"{a.get('city', '')} {a.get('state', '')} {z[:5]}".strip()] if x),
    }


def _tax(t: dict) -> dict:
    text = f"{t.get('code', '')} {t.get('desc', '')}".strip() + (" (primary)" if t.get("primary") else "")
    return {"code": t.get("code", ""), "desc": t.get("desc", ""), "primary": bool(t.get("primary")), "group": t.get("taxonomy_group") or "",
            "license": t.get("license") or "", "state": t.get("state") or "", "text": text}


def _tax_list(taxes: list[dict]) -> list[dict]:
    """NPPES taxonomies, primary first, plus group taxonomies such as 193200000X Multi-Specialty Group as their own entries."""
    out = [_tax(t) for t in sorted(taxes, key=lambda t: not t.get("primary"))]
    seen = {x["code"] for x in out}
    for t in taxes:
        g = (t.get("taxonomy_group") or "").strip()
        code = g.split(" ")[0] if g else ""
        if code and code not in seen:
            seen.add(code)
            desc = g[len(code):].strip(" -")
            out.append({"code": code, "desc": desc, "primary": False, "group": "", "license": "", "state": "", "text": f"{code} {desc}".strip()})
    return out


TAX_CODE = re.compile(r"\b[0-9]{3}[0-9A-Z]{6}X\b", re.I)


def taxonomy_codes(reg: dict) -> set[str]:
    """Every taxonomy code NPPES lists, including group taxonomies such as 193200000X Multi-Specialty Group."""
    out = set()
    for t in reg.get("taxonomies") or []:
        out.add(t["code"].upper())
        out.update(c.upper() for c in TAX_CODE.findall(t["group"]))
    if reg.get("taxonomy_code"):
        out.add(reg["taxonomy_code"].upper())
    return out


def normalize(res: dict) -> dict:
    b = res.get("basic", {})
    org = res.get("enumeration_type") == "NPI-2"
    taxes = res.get("taxonomies") or []
    tax = next((t for t in taxes if t.get("primary")), taxes[0] if taxes else {})
    addrs = res.get("addresses") or []
    loc = next((a for a in addrs if a.get("address_purpose") == "LOCATION"), {})
    mail = next((a for a in addrs if a.get("address_purpose") == "MAILING"), {})
    person = " ".join(x for x in [b.get("first_name", ""), b.get("middle_name", ""), b.get("last_name", "")] if x).title()
    return {
        "npi": str(res.get("number", "")),
        "type": "organization" if org else "individual",
        "name": b.get("organization_name", "") if org else person,
        "first": (b.get("first_name") or "").lower(), "last": (b.get("last_name") or "").lower(),
        "credential": b.get("credential", ""),
        "active": b.get("status") == "A", "status": "Active" if b.get("status") == "A" else (b.get("status") or "Unknown"),
        "enumerated": b.get("enumeration_date", ""), "updated": b.get("last_updated", ""),
        "taxonomy_code": tax.get("code", ""), "taxonomy": tax.get("desc", ""),
        "license": tax.get("license") or "", "license_state": tax.get("state") or "",
        "other_taxonomies": [f"{t.get('code')} {t.get('desc')}" for t in taxes if t is not tax],
        "taxonomies": _tax_list(taxes),
        "taxonomies_text": "; ".join(x["text"] for x in _tax_list(taxes)),
        "location": _addr(loc), "mailing": _addr(mail),
        "other_locations": [_addr(a) for a in (res.get("practiceLocations") or []) if a.get("address_1")],
        "authorized_official": " ".join(x for x in [b.get("authorized_official_first_name", ""), b.get("authorized_official_last_name", "")] if x).title(),
    }


# ---------- comparisons ----------
def _words(s: str) -> list[str]:
    return [w for w in re.split(r"[^a-z0-9-]+", (s or "").lower()) if w]


def name_status(ours: str, reg: dict) -> tuple[str, str]:
    before_comma = re.sub(r"^\s*dr\.?\s+", "", (ours or ""), flags=re.I).split(",")[0]
    words = [w.strip("-") for w in _words(before_comma) if w not in CREDENTIALS]
    first, last = reg["first"], reg["last"]
    if first in words and last in words:
        return "ok", ""
    if last in words:
        return "warn", "Last name matches but the first name differs. Use the exact legal name from NPPES on applications."
    return "bad", "Name does not match NPPES. Check that this is the right NPI."


def org_name_status(ours: str, reg_name: str) -> tuple[str, str]:
    a = [w for w in _words(ours) if w not in COMPANY_WORDS]
    b = [w for w in _words(reg_name) if w not in COMPANY_WORDS]
    if a == b:
        return "ok", ""
    if a and set(a) <= set(b) or b and set(b) <= set(a):
        return "warn", "Close, but not exactly the NPPES legal name. Use the NPPES name on applications."
    return "bad", "Group name does not match NPPES. Check that this is the right group NPI."


def _addr_key(text: str) -> tuple[str, str]:
    num = re.match(r"\s*(\d+)", text or "")
    zips = re.findall(r"\b(\d{5})(?:-\d{4})?\b", text or "")
    return (num.group(1) if num else "", zips[-1] if zips else "")


def _same_addr(ours: str, a: dict) -> bool:
    if not a.get("line1"):
        return False
    n1, z1 = _addr_key(ours)
    n2, z2 = _addr_key(a["line1"] + " " + a["zip"])
    return n1 == n2 and (not z1 or z1 == z2)


def address_status(ours: str, reg_addr: dict, reg: dict | None = None) -> tuple[str, str]:
    if not ours:
        return "info", "No practice address on our side to compare."
    if _same_addr(ours, reg_addr):
        return "ok", ""
    if reg and any(_same_addr(ours, a) for a in reg.get("other_locations") or []):
        return "ok", "Matches an additional practice location listed in NPPES."
    if not reg_addr.get("line1"):
        return "info", "NPPES has no practice location."
    if reg and _same_addr(ours, reg.get("mailing") or {}):
        return "warn", "This is the NPPES mailing address, not the practice location. Payers want the practice location."
    return "warn", ("Saved as you typed it, but NPPES lists a different practice location. Payers compare applications with NPPES: "
                    "add this location in NPPES (nppes.cms.hhs.gov) or explain it on the application.")


def taxonomy_status(ours: str, reg: dict) -> tuple[str, str]:
    if not reg["taxonomy_code"]:
        return "info", "NPPES lists no taxonomy."
    if not ours:
        return "info", "No specialty on our side. Use the NPPES taxonomy."
    o = ours.lower()
    codes = {c.upper() for c in TAX_CODE.findall(ours)}
    if reg["taxonomy_code"].lower() in o:
        return "ok", ""
    others = [t for t in reg.get("taxonomies") or [] if not t["primary"]]
    if codes and codes <= taxonomy_codes(reg):
        return "ok", f"Matches a secondary NPPES taxonomy. The primary one is {reg['taxonomy_code']} {reg['taxonomy']}. Use the taxonomy that fits the services you bill to each payer."
    generic = {"nurse", "practitioner", "physician", "medicine", "health", "and", "of", "the", "general", "specialist"}
    ow = {w for w in _words(o) if len(w) > 3 and w not in generic}

    def close(desc: str) -> bool:
        rw = {w for w in _words(desc) if len(w) > 3 and w not in generic}
        return bool(ow & rw or any(w.startswith(x[:5]) for w in ow for x in rw))
    if not codes and close(reg["taxonomy"]):
        return "ok", ""
    if not codes and any(close(t["desc"]) for t in others):
        return "ok", "Matches a secondary NPPES taxonomy."
    if codes - taxonomy_codes(reg):
        return "warn", f"Taxonomy {', '.join(sorted(codes - taxonomy_codes(reg)))} is not in NPPES. Payers check taxonomy codes against NPPES. Add it in NPPES or pick one that NPPES lists."
    return "warn", "Specialty and NPPES taxonomy look different. Payers use the taxonomy code."


def group_taxonomy_status(ours: str, reg: dict) -> tuple[str, str]:
    have = taxonomy_codes(reg)
    if not have:
        return "info", "NPPES lists no taxonomy."
    codes = {c.upper() for c in TAX_CODE.findall(ours or "")}
    if not codes:
        return "info", "No taxonomy codes on our side. Click Look up to copy them from NPPES."
    missing = codes - have
    if missing:
        return "warn", f"{', '.join(sorted(missing))} is not on this group's NPPES record. Add it in NPPES or remove it here."
    left = have - codes
    return "ok", (f"{len(left)} more in NPPES not saved here: {', '.join(sorted(left))}." if left else "")


def _row(item: str, ours: str, registry: str, st: tuple[str, str]) -> dict:
    return {"item": item, "ours": ours or "Not added", "registry": registry or "Not listed", "status": st[0], "note": st[1]}


def provider_checks(p, reg: dict | None, group, group_reg: dict | None, license_doc=None, default_address: str = "") -> list[dict]:
    rows: list[dict] = []
    if reg is None:
        return [_row("Provider NPI", p.npi, "Not found", ("bad", "This NPI is not in NPPES. Check the number with the provider."))]
    rows.append(_row("NPI type", "Individual provider", "Individual (NPI-1)" if reg["type"] == "individual" else "Organization (NPI-2)",
                     ("ok", "") if reg["type"] == "individual"
                     else ("bad", "This is an organization (group) NPI. Enter the provider's own individual NPI here, and the group NPI on the group.")))
    rows.append(_row("NPI status", "Must be active", reg["status"], ("ok", "") if reg["active"] else ("bad", "The NPI is not active. The provider must reactivate it in NPPES.")))
    if reg["type"] == "individual":
        rows.append(_row("Name", p.name, f"{reg['name']}{', ' + reg['credential'] if reg['credential'] else ''}", name_status(p.name, reg)))
    rows.append(_row("Specialty / taxonomy", p.specialty, reg.get("taxonomies_text") or f"{reg['taxonomy_code']} {reg['taxonomy']}".strip(), taxonomy_status(p.specialty, reg)))
    st = ("ok", "") if not p.state or p.state == reg["license_state"] else \
        ("warn", "The license in NPPES is from another state. Make sure the provider is licensed where they practice.")
    if not reg["license_state"]:
        st = ("info", "NPPES lists no license state.")
    rows.append(_row("License state", p.state, reg["license_state"], st))
    lic_no = license_doc.number if license_doc else ""
    if lic_no and reg["license"]:
        same = re.sub(r"[^a-z0-9]", "", lic_no.lower()).lstrip("0") == re.sub(r"[^a-z0-9]", "", reg["license"].lower()).lstrip("0")
        rows.append(_row("License number", lic_no, reg["license"], ("ok", "") if same else ("warn", "License number differs from the uploaded license.")))
    else:
        rows.append(_row("License number", lic_no, reg["license"], ("info", "Upload the state license so the number can be compared.") if reg["license"] else ("info", "")))
    ours_addr = p.practice_address or (group.address if group else "") or default_address
    rows.append(_row("Practice location", ours_addr, reg["location"]["text"], address_status(ours_addr, reg["location"], reg)))
    if group:
        rows += group_rows(group, group_reg, prefix="Group ")
    else:
        rows.append(_row("Group", "None (solo)", "", ("info", "Not linked to a group. If the provider bills under a group, pick the group so its NPI and Tax ID go on applications.")))
    return rows


def group_rows(g, reg: dict | None, prefix: str = "Group ") -> list[dict]:
    if not g.npi:
        return [_row(prefix + "NPI", "", "", ("warn", "The group has no NPI. Add the group (Type 2) NPI."))]
    if reg is None:
        return [_row(prefix + "NPI", g.npi, "Not found", ("bad", "This group NPI is not in NPPES."))]
    rows = [
        _row(prefix + "NPI type", "Organization", "Organization (NPI-2)" if reg["type"] == "organization" else "Individual (NPI-1)",
             ("ok", "") if reg["type"] == "organization" else ("bad", "This is an individual NPI. A group needs an organization (Type 2) NPI.")),
        _row(prefix + "NPI status", "Must be active", reg["status"], ("ok", "") if reg["active"] else ("bad", "The group NPI is not active.")),
    ]
    if reg["type"] == "organization":
        rows.append(_row(prefix + "legal name", g.name, reg["name"], org_name_status(g.name, reg["name"])))
    rows.append(_row(prefix + "taxonomy", g.taxonomy, reg.get("taxonomies_text", ""), group_taxonomy_status(g.taxonomy, reg)))
    rows.append(_row(prefix + "location", g.address, reg["location"]["text"], address_status(g.address, reg["location"], reg)))
    return rows


def summary(rows: list[dict]) -> str:
    if any(r["status"] == "bad" for r in rows):
        return "bad"
    return "warn" if any(r["status"] == "warn" for r in rows) else "ok"


def check_record(rows: list[dict], reg: dict | None) -> dict:
    return {"checked_at": datetime.now(timezone.utc).isoformat(), "result": summary(rows), "rows": rows, "registry": reg}
