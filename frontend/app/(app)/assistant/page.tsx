"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useApp, useCrumbs } from "@/lib/app-context";

type Msg = { role: "user" | "assistant"; text: string; proposal?: any; by?: string; done?: boolean };

const EXAMPLES = [
  "What needs attention today?",
  "Which applications have been pending over 60 days?",
  "Which documents expire in the next 30 days?",
  "Summarize this week",
  "Prepare follow-ups for pending Medicare applications",
];

export default function AssistantPage() {
  const { meta, toast, user, reloadMeta } = useApp();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useCrumbs(<>Assistant</>, "assistant");
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [msgs, busy]);

  async function ask(text: string) {
    const question = text.trim();
    if (!question || busy) return;
    const history = msgs.map((m) => ({ role: m.role, text: m.text }));
    setMsgs((m) => [...m, { role: "user", text: question }]);
    setQ("");
    setBusy(true);
    try {
      const r = await api("/assistant/ask", { body: { question, history } });
      setMsgs((m) => [...m, { role: "assistant", text: r.answer, proposal: r.proposal, by: r.by }]);
    } catch (e: any) {
      setMsgs((m) => [...m, { role: "assistant", text: "Sorry, that did not work: " + e.message }]);
    } finally { setBusy(false); }
  }

  async function draft(i: number, ids: number[]) {
    setBusy(true);
    try {
      const r = await api("/assistant/draft-followups", { body: { enrollment_ids: ids } });
      toast(`Drafted ${r.drafted.length} follow-up email${r.drafted.length === 1 ? "" : "s"}. They wait for approval in Follow-ups.`);
      setMsgs((m) => m.map((x, k) => k === i ? { ...x, done: true } : x));
      reloadMeta();
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  }

  return (
    <>
      <div className="pagehead">
        <div><h1>Assistant</h1>
          <p className="sub">Ask about providers, applications and documents. It only reads CredFlow data and never sends, submits or changes anything on its own. Check answers before acting on them.</p></div>
        {msgs.length > 0 && <button className="btn" onClick={() => setMsgs([])}>New conversation</button>}
      </div>
      {!meta.ai_live && <div className="banner amber" style={{ marginBottom: 14 }}>Demo mode: no Claude API key is set, so the assistant answers the common questions below with fixed rules. Add ANTHROPIC_API_KEY in backend/.env for free-form questions.</div>}
      <section className="card">
        <div className="pad" style={{ display: "flex", flexDirection: "column", gap: 12, minHeight: 260, maxHeight: "60vh", overflow: "auto" }}>
          {!msgs.length && (
            <div className="muted small">Try one of these:
              <div className="btns" style={{ marginTop: 8 }}>{EXAMPLES.map((x) => <button key={x} className="btn sm" onClick={() => ask(x)}>{x}</button>)}</div>
            </div>
          )}
          {msgs.map((m, i) => (
            <div key={i} style={{ alignSelf: m.role === "user" ? "flex-end" : "flex-start", maxWidth: "85%" }}>
              <div className={m.role === "user" ? "chip blue" : "email"} style={m.role === "user" ? { whiteSpace: "pre-wrap", fontSize: 14, fontWeight: 500, borderRadius: 12, padding: "8px 12px" } : { whiteSpace: "pre-wrap" }}>{m.text}</div>
              {m.by && <div className="small muted" style={{ marginTop: 2 }}>{m.by}</div>}
              {m.proposal?.action === "draft_followups" && (
                <div className="card pad" style={{ marginTop: 6 }}>
                  <b className="small">Suggested: draft {m.proposal.items.length} follow-up email{m.proposal.items.length === 1 ? "" : "s"}</b>
                  <ul className="small" style={{ margin: "6px 0", paddingLeft: 18 }}>
                    {m.proposal.items.map((x: any) => <li key={x.enrollment_id}><Link href={x.href}>{x.provider}, {x.payer}</Link>: {x.days_waiting} days</li>)}
                  </ul>
                  {m.done ? <span className="chip green">Drafted. <Link href="/followups">Review in Follow-ups</Link></span>
                    : user.role === "viewer" ? <span className="small muted">Viewers cannot draft emails.</span>
                    : <div className="btns"><button className="btn sm primary" disabled={busy} onClick={() => draft(i, m.proposal.items.map((x: any) => x.enrollment_id))}>Draft them</button>
                      <span className="small muted">Drafts only. Nothing is sent until someone approves each one.</span></div>}
                </div>
              )}
            </div>
          ))}
          {busy && <div className="small muted">Looking it up…</div>}
          <div ref={end} />
        </div>
        <form className="pad" style={{ display: "flex", gap: 8, borderTop: "1px solid var(--line)" }} onSubmit={(e) => { e.preventDefault(); ask(q); }}>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask a question, e.g. What is missing for Dr. Smith?" style={{ flex: 1 }} aria-label="Question" maxLength={2000} />
          <button className="btn primary" disabled={busy || !q.trim()}>Ask</button>
        </form>
      </section>
    </>
  );
}
