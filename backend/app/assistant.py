"""Credentialing assistant: answers questions from the app's own data.

The assistant can only read, through the fixed lookups below (no SSN, date of birth or document files are ever
given to it). It can suggest one action, drafting follow-up emails, which a person must confirm with a click.
With a Claude API key, Claude picks the lookups and writes the answer from their results only.
Without one, simple built-in rules answer the most common questions.
"""
import json
import re
from datetime import date, timedelta

import anthropic
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from . import ai, credfile
from .models import AIUsage, Enrollment, Provider
from .payers import AI_MODELS, FOLLOWUP_AFTER_DAYS, PAYERS, STAGES
from .services import days_left, days_pending, enr_href, enr_name, get_setting, pending_followup


def _providers(db: Session) -> list[Provider]:
    return db.scalars(select(Provider).where(Provider.archived_at.is_(None))
                      .options(selectinload(Provider.enrollments).selectinload(Enrollment.followups), selectinload(Provider.documents),
                               selectinload(Provider.work_history))).all()


# ---------- read-only lookups ----------
def find_provider(db: Session, name: str) -> list[dict]:
    words = [w for w in re.findall(r"[a-z0-9]+", name.lower()) if w not in ("dr", "md", "np")]
    if not words:
        return []
    full, partial = [], []
    for p in _providers(db):
        pw = re.findall(r"[a-z0-9]+", p.name.lower())
        row = {"provider_id": p.id, "name": p.name, "specialty": p.specialty, "state": p.state, "href": f"/providers/{p.id}"}
        if all(w in pw for w in words):
            full.append(row)
        elif any(len(w) > 3 and w in pw for w in words):
            partial.append(row)
    return (full or partial)[:10]


def provider_overview(db: Session, provider_id: int) -> dict:
    p = next((x for x in _providers(db) if x.id == provider_id), None)
    if not p:
        return {"error": "No such provider"}
    cl = credfile.checklist(p)
    return {
        "name": p.name, "href": f"/providers/{p.id}", "specialty": p.specialty, "state": p.state,
        "credentialing_file": credfile.file_summary(cl),
        "missing_or_needs_attention": [{"item": c["item"], "status": c["status"], "detail": c.get("text", "")} for c in cl if c["status"] in ("bad", "warn", "todo")],
        "documents_expiring_90_days": [{"type": d.doc_type, "expires_on": d.expires_on.isoformat(), "days_left": days_left(d.expires_on)}
                                       for d in p.documents if d.expires_on and days_left(d.expires_on) <= 90],
        "caqh_attest_due": p.caqh_attest_due.isoformat() if p.caqh_attest_due else None,
        "enrollments": [{"payer": enr_name(e), "stage": STAGES[e.stage], "days_waiting": days_pending(e) or None, "href": enr_href(e)} for e in p.enrollments],
    }


def pending_applications(db: Session, min_days: int = 0, payer: str = "") -> list[dict]:
    pl = payer.lower()
    rows = [{"provider": p.name, "payer": enr_name(e), "stage": STAGES[e.stage], "days_waiting": days_pending(e),
             "submitted_on": e.submitted_on.isoformat() if e.submitted_on else None, "href": enr_href(e)}
            for p in _providers(db) for e in p.enrollments
            if e.stage in (3, 4) and days_pending(e) >= min_days and (not pl or pl in enr_name(e).lower())]
    return sorted(rows, key=lambda r: -r["days_waiting"])[:50]


def expiring_documents(db: Session, days: int = 30) -> list[dict]:
    rows = [{"provider": p.name, "document": d.doc_type, "expires_on": d.expires_on.isoformat(), "days_left": days_left(d.expires_on),
             "href": f"/providers/{p.id}?tab=documents"}
            for p in _providers(db) for d in p.documents if d.expires_on and days_left(d.expires_on) <= days]
    return sorted(rows, key=lambda r: r["days_left"])[:60]


def missing_items(db: Session) -> list[dict]:
    out = []
    for p in _providers(db):
        cl = credfile.checklist(p)
        miss = [c["item"] for c in cl if c["status"] in ("bad", "todo")]
        if miss:
            out.append({"provider": p.name, "missing": miss, "href": f"/providers/{p.id}?tab=checklist"})
    return sorted(out, key=lambda r: -len(r["missing"]))[:40]


def attention_today(db: Session) -> list[dict]:
    from .routers.enrollments import dashboard
    q = dashboard(db=db, user=None)["queue"]  # the same list the dashboard shows
    return [{"what": x["text"], "kind": x["label"], "href": x["href"]} for x in q[:25]]


def week_summary(db: Session) -> dict:
    from .models import EnrollmentEvent
    from sqlalchemy import func, or_
    since = date.today() - timedelta(days=7)
    def n(*words):
        return db.scalar(select(func.count()).select_from(EnrollmentEvent).where(EnrollmentEvent.at >= since, or_(*[EnrollmentEvent.text.like(w) for w in words]))) or 0
    return {"from": since.isoformat(), "to": date.today().isoformat(), "submitted": n("Submitted to %"), "approved": n("Approved:%"),
            "rejected": n("Denied by %"), "status_checks": n("Status check%"), "waiting_on_payers": len(pending_applications(db)),
            "waiting_over_60_days": len(pending_applications(db, 60)), "documents_expiring_30_days": len(expiring_documents(db, 30))}


def followup_candidates(db: Session, payer: str = "", min_days: int = FOLLOWUP_AFTER_DAYS) -> list[dict]:
    pl = payer.lower()
    return [{"enrollment_id": e.id, "provider": p.name, "payer": enr_name(e), "days_waiting": days_pending(e), "href": enr_href(e)}
            for p in _providers(db) for e in p.enrollments
            if e.stage in (3, 4) and days_pending(e) >= min_days and not pending_followup(e) and (not pl or pl in enr_name(e).lower())]


TOOLS = [
    {"name": "find_provider", "description": "Find providers by name. Use first to get a provider_id.",
     "input_schema": {"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]}},
    {"name": "provider_overview", "description": "One provider: credentialing file items missing or needing attention, expiring documents, CAQH date and every enrollment's stage.",
     "input_schema": {"type": "object", "properties": {"provider_id": {"type": "integer"}}, "required": ["provider_id"]}},
    {"name": "pending_applications", "description": "Applications submitted and waiting on the payer, longest first. Filter by minimum days waiting and payer name.",
     "input_schema": {"type": "object", "properties": {"min_days": {"type": "integer"}, "payer": {"type": "string"}}}},
    {"name": "expiring_documents", "description": "Documents expiring within N days (negative days_left means already expired).",
     "input_schema": {"type": "object", "properties": {"days": {"type": "integer"}}}},
    {"name": "missing_items", "description": "Providers whose credentialing file has missing items, with the list.",
     "input_schema": {"type": "object", "properties": {}}},
    {"name": "attention_today", "description": "The dashboard work queue: what needs a person today.",
     "input_schema": {"type": "object", "properties": {}}},
    {"name": "week_summary", "description": "Counts for the last 7 days, for a weekly report.",
     "input_schema": {"type": "object", "properties": {}}},
    {"name": "propose_followups", "description": "List applications that can get a follow-up email now. The user must confirm before anything is drafted.",
     "input_schema": {"type": "object", "properties": {"payer": {"type": "string"}, "min_days": {"type": "integer"}}}},
]


def _run_tool(db: Session, name: str, args: dict, ctx: dict):
    if name == "find_provider":
        return find_provider(db, args.get("name", ""))
    if name == "provider_overview":
        return provider_overview(db, int(args.get("provider_id", 0)))
    if name == "pending_applications":
        return pending_applications(db, int(args.get("min_days") or 0), args.get("payer") or "")
    if name == "expiring_documents":
        return expiring_documents(db, int(args.get("days") or 30))
    if name == "missing_items":
        return missing_items(db)
    if name == "attention_today":
        return attention_today(db)
    if name == "week_summary":
        return week_summary(db)
    if name == "propose_followups":
        c = followup_candidates(db, args.get("payer") or "", int(args.get("min_days") or FOLLOWUP_AFTER_DAYS))
        ctx["proposal"] = {"action": "draft_followups", "items": c} if c else None
        return c
    return {"error": "Unknown tool"}


SYSTEM = """You are the assistant inside CredFlow AI, a healthcare credentialing app used by a small team.
Answer the team member's question using only the results of the lookup tools. Never invent providers, dates, payer answers,
statuses or verification results. If the lookups do not contain the answer, say so plainly and say where in the app to look.
You cannot change anything. To prepare follow-up emails, call propose_followups; the app then shows a button the person must click.
Write short, plain answers with lists where helpful. Mention provider and payer names exactly as given. Do not use dashes as punctuation."""


def ask(db: Session, question: str, history: list[dict] | None = None) -> dict:
    question = question.strip()[:2000]
    ctx: dict = {"proposal": None, "links": []}
    if not ai.ai_live():
        return _rules(db, question, ctx)
    m = AI_MODELS.get(get_setting(db, "ai_model"), AI_MODELS["sonnet"])
    msgs = [*[{"role": h["role"], "content": h["text"]} for h in (history or [])[-6:] if h.get("role") in ("user", "assistant")],
            {"role": "user", "content": f"Today is {date.today().isoformat()}.\n\n{question}"}]
    client = ai._get_client()
    for _ in range(8):
        try:
            resp = client.messages.create(model=m["id"], max_tokens=4000, system=SYSTEM, tools=TOOLS, messages=msgs)
        except anthropic.APIError as e:
            raise ai.AIError(f"Claude API error: {getattr(e, 'message', e)}")
        u = resp.usage
        db.add(AIUsage(model=m["name"], purpose="Assistant", input_tokens=u.input_tokens, output_tokens=u.output_tokens,
                       cost_usd=(u.input_tokens * m["in"] + u.output_tokens * m["out"]) / 1e6))
        db.commit()
        if resp.stop_reason != "tool_use":
            text = "".join(b.text for b in resp.content if b.type == "text").strip()
            return {"answer": text or "I could not find an answer.", "proposal": ctx["proposal"], "by": m["name"]}
        msgs.append({"role": "assistant", "content": resp.content})
        results = []
        for b in resp.content:
            if b.type == "tool_use":
                out = _run_tool(db, b.name, dict(b.input or {}), ctx)
                results.append({"type": "tool_result", "tool_use_id": b.id, "content": json.dumps(out, default=str)[:30000]})
        msgs.append({"role": "user", "content": results})
    return {"answer": "That question needed too many lookups. Try asking something more specific.", "proposal": ctx["proposal"], "by": m["name"]}


# ---------- without an API key ----------
def _lines(rows: list[dict], fmt) -> str:
    return "\n".join(f"- {fmt(r)}" for r in rows) if rows else "None."


def _rules(db: Session, q: str, ctx: dict) -> dict:
    ql = q.lower()
    num = re.search(r"(\d+)\s*(?:days?|d\b)", ql)
    n = int(num.group(1)) if num else None
    payer = next((name for name in PAYERS if name.lower().split()[0] in ql and len(name.split()[0]) > 3), "")
    payer_word = payer.split()[0] if payer else ""
    demo = "Demo mode (no Claude key)"

    if "follow" in ql and any(w in ql for w in ("prepare", "draft", "write", "send")):
        c = followup_candidates(db, payer_word, n or FOLLOWUP_AFTER_DAYS)
        ctx["proposal"] = {"action": "draft_followups", "items": c} if c else None
        return {"answer": (f"{len(c)} application(s) can get a follow-up email now:\n" + _lines(c, lambda r: f"{r['provider']}, {r['payer']}: {r['days_waiting']} days")
                           + "\n\nClick the button below to draft them. They will wait for approval on the Follow-ups page.") if c
                else "No submitted application needs a follow-up right now (or one is already drafted).", "proposal": ctx["proposal"], "by": demo}
    if "expir" in ql:
        rows = expiring_documents(db, n or 30)
        return {"answer": f"Documents expiring within {n or 30} days:\n" + _lines(rows, lambda r: f"{r['provider']}: {r['document']} " + (f"expired {-r['days_left']} days ago" if r['days_left'] < 0 else f"in {r['days_left']} days ({r['expires_on']})")), "proposal": None, "by": demo}
    if any(w in ql for w in ("pending", "waiting", "over", "longer than", "more than")) and ("application" in ql or "pending" in ql):
        rows = pending_applications(db, n or 0, payer_word)
        return {"answer": f"Applications waiting on the payer{f' for more than {n} days' if n else ''}{f' ({payer_word})' if payer_word else ''}:\n"
                          + _lines(rows, lambda r: f"{r['provider']}, {r['payer']}: {r['days_waiting']} days ({r['stage']})"), "proposal": None, "by": demo}
    if "report" in ql or "week" in ql:
        s = week_summary(db)
        return {"answer": f"Last 7 days ({s['from']} to {s['to']}):\n- Submitted: {s['submitted']}\n- Approved: {s['approved']}\n- Rejected: {s['rejected']}\n"
                          f"- Status checks: {s['status_checks']}\n- Waiting on payers now: {s['waiting_on_payers']} ({s['waiting_over_60_days']} over 60 days)\n"
                          f"- Documents expiring within 30 days: {s['documents_expiring_30_days']}", "proposal": None, "by": demo}
    if any(w in ql for w in ("attention", "today", "need me", "to do")):
        rows = attention_today(db)
        return {"answer": "Needs a person today:\n" + _lines(rows, lambda r: f"{r['kind']}: {r['what']}"), "proposal": None, "by": demo}
    m = re.search(r"(?:for|about|of)\s+(?:dr\.?\s+)?([a-z0-9][a-z0-9 .'-]+?)\s*\??$", ql)
    if m or "missing" in ql:
        if m:
            found = find_provider(db, m.group(1))
            if len(found) == 1:
                o = provider_overview(db, found[0]["provider_id"])
                miss = o["missing_or_needs_attention"]
                return {"answer": f"{o['name']}: credentialing file {o['credentialing_file']['done']} of {o['credentialing_file']['total']} done.\n"
                                  + ("Missing or needs attention:\n" + _lines(miss, lambda r: f"{r['item']}" + (f": {r['detail']}" if r['detail'] else "")) if miss else "Nothing missing in the credentialing file.")
                                  + ("\nExpiring soon:\n" + _lines(o["documents_expiring_90_days"], lambda r: f"{r['type']} on {r['expires_on']}") if o["documents_expiring_90_days"] else ""),
                        "proposal": None, "by": demo}
            if len(found) > 1:
                return {"answer": "Several providers match: " + ", ".join(f["name"] for f in found) + ". Use the full name.", "proposal": None, "by": demo}
        rows = missing_items(db)
        return {"answer": "Providers with missing items:\n" + _lines(rows, lambda r: f"{r['provider']}: {', '.join(r['missing'])}"), "proposal": None, "by": demo}
    return {"answer": "Without a Claude API key I can answer these:\n- What is missing for (provider name)?\n- Which applications have been pending over 60 days?\n"
                      "- Which documents expire in the next 30 days?\n- What needs attention today?\n- Weekly report\n- Prepare follow-ups for pending Medicare applications",
            "proposal": None, "by": demo}
