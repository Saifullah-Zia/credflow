"""Claude calls for document extraction and follow-up emails.

With no ANTHROPIC_API_KEY the app runs in DEMO AI MODE: no calls are made and
simple built-in stand-ins are used instead, so everything can be tested free.
"""
import base64
import json
import os

import anthropic
from sqlalchemy.orm import Session

from .config import settings
from .models import AIUsage
from .payers import AI_MODELS, DOC_TYPES


class AIError(Exception):
    """A user-facing AI failure message."""


def api_key() -> str:
    return settings.anthropic_api_key or os.environ.get("ANTHROPIC_API_KEY", "")


def ai_live() -> bool:
    return bool(api_key())


_client: anthropic.Anthropic | None = None


def _get_client() -> anthropic.Anthropic:
    global _client
    if _client is None:
        _client = anthropic.Anthropic(api_key=api_key(), timeout=180)
    return _client


def _call(db: Session, model_key: str, purpose: str, system: str, content: list, *, effort: str, schema: dict | None = None) -> tuple[str, str]:
    """Send one request. Returns (text, model display name). Records token usage and cost."""
    m = AI_MODELS.get(model_key, AI_MODELS["sonnet"])
    output_config: dict = {"effort": effort}
    if schema:
        output_config["format"] = {"type": "json_schema", "schema": schema}
    kwargs = dict(
        model=m["id"],
        max_tokens=16000,
        system=system,
        messages=[{"role": "user", "content": content}],
        output_config=output_config,
    )
    client = _get_client()
    try:
        if model_key in ("sonnet", "opus"):
            # If a safety classifier declines, the API re-runs the request on a fallback model.
            resp = client.beta.messages.create(betas=["server-side-fallback-2026-07-01"], fallbacks="default", **kwargs)
        else:
            resp = client.messages.create(**kwargs)
    except anthropic.AuthenticationError:
        raise AIError("The Claude API key is not valid. Check ANTHROPIC_API_KEY in backend/.env.")
    except anthropic.PermissionDeniedError:
        raise AIError("The Claude API key does not have access to this model.")
    except anthropic.RateLimitError:
        raise AIError("Claude is busy (rate limit). Try again in a minute.")
    except anthropic.BadRequestError as e:
        raise AIError(f"Claude could not process this request: {e.message}")
    except anthropic.APIStatusError as e:
        raise AIError(f"Claude API error ({e.status_code}). Try again shortly.")
    except anthropic.APIConnectionError:
        raise AIError("Could not reach the Claude API. Check the internet connection.")

    u = resp.usage
    cost = (u.input_tokens * m["in"] + u.output_tokens * m["out"]) / 1e6
    db.add(AIUsage(model=m["name"], purpose=purpose, input_tokens=u.input_tokens, output_tokens=u.output_tokens, cost_usd=cost))
    db.commit()

    if resp.stop_reason == "refusal":
        raise AIError("Claude declined to process this request.")
    if resp.stop_reason == "max_tokens":
        raise AIError("Claude's answer was cut off. Try again.")
    text = "".join(b.text for b in resp.content if b.type == "text").strip()
    return text, m["name"]


# ============ Document extraction ============

EXTRACTION_FIELDS = ["provider_name", "document_number", "issue_date", "expiry_date", "issuing_state", "npi", "specialty", "date_of_birth",
                     "issuer", "coverage_limits"]

EXTRACTION_SCHEMA = {
    "type": "object",
    "properties": {
        "doc_type": {"type": "string", "enum": DOC_TYPES},
        "provider_name": {"type": "string"},
        "document_number": {"type": "string"},
        "issue_date": {"type": "string"},
        "expiry_date": {"type": "string"},
        "issuing_state": {"type": "string"},
        "npi": {"type": "string"},
        "specialty": {"type": "string"},
        "date_of_birth": {"type": "string"},
        "issuer": {"type": "string"},
        "coverage_limits": {"type": "string"},
        "notes": {"type": "string"},
        "uncertain_fields": {"type": "array", "items": {"type": "string", "enum": EXTRACTION_FIELDS}},
    },
    "required": ["doc_type", *EXTRACTION_FIELDS, "notes", "uncertain_fields"],
    "additionalProperties": False,
}

EXTRACTION_SYSTEM = f"""You read documents uploaded by a medical credentialing team and pull out the fields they need to enroll a healthcare provider with insurance payers.

Classify the document as one of: {", ".join(DOC_TYPES)}.
"Malpractice COI" is a certificate or face sheet of professional liability insurance; "Malpractice claims history" is a loss run or claims letter.
"State CDS registration" is a state controlled dangerous substance registration (separate from DEA). "Training certificate" is a residency,
fellowship or NP/PA program completion certificate. "Hospital privileges letter" confirms admitting/clinical privileges or a hospital coverage arrangement.
"CAQH attestation" is a CAQH ProView profile or attestation page.

Field rules:
- document_number: the license number, DEA registration number, certificate number or insurance policy number, whichever this document is about. Empty for a CV.
- Dates use YYYY-MM-DD. expiry_date is when the license, registration, certification or policy ends (for CAQH, the next re-attestation date if shown).
- issuing_state is the two-letter US state code of the issuing board, if any.
- npi is a 10-digit National Provider Identifier, only if printed on the document.
- Copy values exactly as printed. Use an empty string for anything not on the document; never infer or invent a value.
- Put a field in uncertain_fields when the text is blurry, cut off, handwritten or ambiguous.
- issuer: who issued it: the insurance carrier, certifying board, training program, hospital or state board.
- coverage_limits: for malpractice insurance only, the limits as printed (for example "$1,000,000 / $3,000,000"). Empty otherwise.
- notes: one short sentence on anything a credentialing specialist should check, or an empty string."""

_IMAGE_TYPES = {"image/png", "image/jpeg", "image/gif", "image/webp"}


def _guess_type(filename: str) -> str:
    f = filename.lower()
    rules = [("cds", "State CDS registration"), ("privilege", "Hospital privileges letter"), ("residency", "Training certificate"),
             ("fellowship", "Training certificate"), ("training", "Training certificate"), ("claims", "Malpractice claims history"),
             ("loss run", "Malpractice claims history"), ("loss_run", "Malpractice claims history"), ("face", "Malpractice COI"), ("dea", "DEA certificate"), ("licen", "State medical license"), ("board", "Board certification"), ("abms", "Board certification"),
             ("malpractice", "Malpractice COI"), ("coi", "Malpractice COI"), ("insurance", "Malpractice COI"), ("caqh", "CAQH attestation"),
             ("cv", "CV"), ("resume", "CV"), ("diploma", "Diploma"), ("w-9", "W-9"), ("w9", "W-9")]
    for key, t in rules:
        if key in f:
            return t
    return "Other"


def extract_document(db: Session, model_key: str, data: bytes, content_type: str, filename: str) -> tuple[dict, str]:
    """Returns (fields, extracted_by)."""
    if not ai_live():
        fields = {k: "" for k in EXTRACTION_FIELDS}
        fields.update(doc_type=_guess_type(filename), notes="Demo AI mode: type guessed from the file name. Enter the number and expiry by hand.",
                      uncertain_fields=["document_number", "expiry_date"])
        return fields, "demo"

    b64 = base64.standard_b64encode(data).decode()
    if content_type == "application/pdf":
        block = {"type": "document", "source": {"type": "base64", "media_type": "application/pdf", "data": b64}}
    elif content_type in _IMAGE_TYPES:
        block = {"type": "image", "source": {"type": "base64", "media_type": content_type, "data": b64}}
    else:
        raise AIError("AI can read PDF, PNG, JPG, GIF and WEBP files. Upload the document in one of those formats.")

    text, model_name = _call(db, model_key, "Document reading", EXTRACTION_SYSTEM,
                             [block, {"type": "text", "text": f"File name: {filename}\nExtract the fields from this document."}],
                             effort="medium", schema=EXTRACTION_SCHEMA)
    try:
        fields = json.loads(text)
    except json.JSONDecodeError:
        raise AIError("Claude returned an unreadable answer. Try the upload again.")
    return fields, model_name


# ============ Follow-up emails ============

def template_followup(p: dict) -> str:
    return (
        f"Subject: Credentialing status: {p['provider']} (NPI {p['npi']})\n\n"
        f"Hello {p['payer']} Provider Enrollment team,\n\n"
        f"We submitted a credentialing application for {p['provider']}, {p['specialty']}, on {p['submitted']} ({p['days']} days ago). "
        f"Could you please confirm the current status and let us know if any documents are missing?\n\n"
        f"Thank you,\n{p['sender']}\n{p['company']}"
    )


FOLLOWUP_SYSTEM = """You write short, professional follow-up emails from a medical credentialing company to an insurance payer's provider enrollment department.

Write plain text only: first line "Subject: ...", a blank line, then the body, signed with the sender name and company given.
Include the provider's name, NPI, specialty, the payer, the submission date and days pending, and ask for the current status and any missing items.
Keep it under 150 words. Do not invent reference numbers, phone numbers or facts that are not given."""


def draft_followup(db: Session, model_key: str, p: dict, firmer: bool = False, current: str = "") -> tuple[str, str]:
    """p keys: provider, npi, specialty, payer, submitted, days, sender, company, history."""
    if not ai_live():
        if firmer:
            base = current or template_followup(p)
            return base.replace(
                "Could you please confirm the current status",
                f"This application has now been pending for {p['days']} days. Please confirm the current status within 5 business days, or escalate to a supervisor,",
            ), "demo"
        return template_followup(p), "demo"

    facts = "\n".join(f"{k}: {v}" for k, v in p.items() if v)
    ask = ("Rewrite this draft in a firmer tone: state how long it has been pending, ask for a reply within 5 business days, "
           f"and ask for escalation to a supervisor if it cannot be resolved.\n\nCurrent draft:\n{current}") if firmer else "Write the follow-up email."
    text, model_name = _call(db, model_key, "Follow-up email", FOLLOWUP_SYSTEM,
                             [{"type": "text", "text": f"{facts}\n\n{ask}"}], effort="low")
    return text, model_name


# ============ Payer emails ============

EMAIL_SCHEMA = {
    "type": "object",
    "properties": {
        "kind": {"type": "string", "enum": ["approval", "rejection", "panel_closed", "info_request", "received", "other"]},
        "reference": {"type": "string"},
        "payer_provider_id": {"type": "string"},
        "effective_date": {"type": "string"},
        "reason": {"type": "string"},
        "missing_items": {"type": "string"},
    },
    "required": ["kind", "reference", "payer_provider_id", "effective_date", "reason", "missing_items"],
    "additionalProperties": False,
}

EMAIL_SYSTEM = """You read one email that an insurance payer sent to a medical credentialing team about a provider's enrollment.
Say what the email is: approval (enrolled / participating), rejection (application denied), panel_closed (network not taking new providers),
info_request (the payer needs more documents or information), received (application received or in review) or other.
Copy values exactly as written; use an empty string when the email does not state them. Never guess.
- reference: the application, case or tracking number. payer_provider_id: the PTAN, provider ID or Medicaid ID given to the provider.
- effective_date: YYYY-MM-DD. reason: the payer's stated reason for a rejection or closed panel. missing_items: what the payer asks for."""


def read_payer_email(db: Session, model_key: str, subject: str, body: str, found: dict) -> dict:
    """Better reading of an email that already matched one of our providers. Returns kind and extracted fields."""
    text, _ = _call(db, model_key, "Payer email reading", EMAIL_SYSTEM,
                    [{"type": "text", "text": f"Subject: {subject}\n\n{body[:12000]}"}], effort="low", schema=EMAIL_SCHEMA)
    try:
        r = json.loads(text)
    except json.JSONDecodeError:
        raise AIError("Claude returned an unreadable answer.")
    ex = {k: r.get(k, "") for k in ("reference", "payer_provider_id", "effective_date", "reason", "missing_items")}
    return {"kind": r.get("kind", found["kind"]), "extracted": {**found["extracted"], **{k: v for k, v in ex.items() if v}}}
