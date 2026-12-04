"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { useApp } from "@/lib/app-context";
import { fmtDate, fmtDateTime } from "@/lib/ui";

const APPLY: [string, string][] = [["phone", "Phone"], ["email", "Email"], ["practice_address", "Practice address"], ["caqh_id", "CAQH ID"]];
const ANSWER_LABELS: Record<string, string> = {
  phone: "Phone", email: "Email", practice_address: "Practice address", caqh_id: "CAQH ID",
  caqh_attested: "Last CAQH attestation", hospital: "Hospital affiliations", other: "Other notes",
};

/** Private upload links a provider can open without an account. */
export function ProviderLinks({ p, missing, onApplied }: { p: any; missing: string[]; onApplied: () => void }) {
  const { meta, toast, user } = useApp();
  const { data, reload } = useApi<any>(`/providers/${p.id}/links`);
  const [form, setForm] = useState<any>(null);
  const [made, setMade] = useState<{ id: number; url: string } | null>(null);
  const [busy, setBusy] = useState("");
  const viewer = user.role === "viewer";

  async function run(key: string, fn: () => Promise<any>, msg: string) {
    setBusy(key);
    try { const r = await fn(); toast(msg); reload(); return r; } catch (e: any) { toast(e.message, true); } finally { setBusy(""); }
  }
  async function create() {
    const r = await run("make", () => api(`/providers/${p.id}/links`, { body: form }), "Link made");
    if (r) { setMade({ id: r.id, url: `${window.location.origin}/p/${r.token}` }); setForm(null); }
  }
  const toggle = (list: string[], v: string) => list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
  const links = data?.links || [];
  const questions: Record<string, string> = data?.questions || {};

  return (
    <div className="pad" style={{ borderTop: "1px solid var(--line)" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <h3 style={{ margin: 0, flex: 1 }}>Provider upload link</h3>
        {!viewer && !form && <button className="btn sm" onClick={() => { setMade(null); setForm({ docs: missing.filter((d) => meta.doc_types.includes(d)).slice(0, 6), questions: [], message: "", days: 14 }); }}>Make a link</button>}
      </div>
      <p className="small muted" style={{ marginTop: 4 }}>A private link the provider opens on their phone or computer to upload documents and answer questions. No account needed. Uploads arrive as unverified documents and answers wait here until you apply them.</p>

      {form && (
        <div className="card pad" style={{ marginTop: 8 }}>
          <b className="small">Documents to ask for</b>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", margin: "6px 0 10px" }}>
            {meta.doc_types.filter((d) => d !== "Other").map((d) => (
              <label key={d} className="small" style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input type="checkbox" checked={form.docs.includes(d)} onChange={() => setForm({ ...form, docs: toggle(form.docs, d) })} /> {d}{missing.includes(d) ? " (missing)" : ""}
              </label>
            ))}
          </div>
          <b className="small">Questions</b>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", margin: "6px 0 10px" }}>
            {Object.entries(questions).map(([k, l]) => (
              <label key={k} className="small" style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input type="checkbox" checked={form.questions.includes(k)} onChange={() => setForm({ ...form, questions: toggle(form.questions, k) })} /> {l}
              </label>
            ))}
          </div>
          <div className="grid g3" style={{ alignItems: "end" }}>
            <div className="field" style={{ gridColumn: "span 2" }}><label htmlFor="lm">Message to the provider (optional)</label>
              <input id="lm" value={form.message} maxLength={1000} onChange={(e) => setForm({ ...form, message: e.target.value })} placeholder="Hi Doctor, please send these for your Aetna enrollment." /></div>
            <div className="field"><label htmlFor="ld">Works for</label>
              <select id="ld" value={form.days} onChange={(e) => setForm({ ...form, days: +e.target.value })}>{[3, 7, 14, 30].map((d) => <option key={d} value={d}>{d} days</option>)}</select></div>
          </div>
          <div className="btns" style={{ marginTop: 10 }}>
            <button className="btn primary" disabled={busy === "make" || (!form.docs.length && !form.questions.length)} onClick={create}>Make link</button>
            <button className="btn" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </div>
      )}

      {made && (
        <div className="card pad" style={{ marginTop: 8, borderColor: "var(--brand)" }}>
          <b>Copy this link now.</b> <span className="small muted">For safety it is only shown once. If you lose it, turn it off and make a new one.</span>
          <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
            <input readOnly value={made.url} onFocus={(e) => e.target.select()} style={{ flex: 1 }} aria-label="Upload link" />
            <button className="btn sm" onClick={() => navigator.clipboard?.writeText(made.url).then(() => toast("Copied"), () => toast("Select the link and copy it", true))}>Copy</button>
            <button className="btn sm" disabled={!p.email || busy === "mail"} title={p.email ? "Send to " + p.email : "Add the provider's email to the profile first"}
              onClick={() => run("mail", () => api(`/links/${made.id}/email`, { body: { url: made.url } }), "Link emailed to " + p.email)}>Email to provider</button>
          </div>
          <p className="small muted" style={{ margin: "6px 0 0" }}>The email only goes to the address on the profile{p.email ? ` (${p.email})` : ""}. The link works while this computer can be reached by the provider.</p>
        </div>
      )}

      {links.length > 0 && (
        <div className="list" style={{ marginTop: 10 }}>
          {links.map((x: any) => (
            <div className="item" key={x.id} style={{ alignItems: "flex-start" }}>
              <div className="grow">
                <div>{x.active ? <span className="chip green">Active</span> : <span className="chip gray">{x.revoked ? "Turned off" : "Expired"}</span>}{" "}
                  <span className="small">Made by {x.created_by} {fmtDate(x.created_at)}, works until {fmtDate(x.expires_at)}</span></div>
                <div className="small muted">Asks for: {[...x.docs, ...x.questions.map((q: string) => questions[q] || q)].join(", ") || "Not added"}</div>
                <div className="small muted">{x.sent_to ? `Emailed to ${x.sent_to}. ` : ""}{x.last_used_at ? `Last opened ${fmtDateTime(x.last_used_at)}. ` : "Not opened yet. "}{x.uploads} upload{x.uploads === 1 ? "" : "s"}.</div>
                {x.answers && (
                  <div className="card pad" style={{ marginTop: 6 }}>
                    <b className="small">Answers sent {fmtDateTime(x.answered_at)}</b>
                    {Object.entries(x.answers).map(([k, v]: any) => {
                      const canApply = APPLY.some(([f]) => f === k);
                      const done = x.applied.includes(k);
                      return (
                        <div key={k} className="small" style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 4 }}>
                          <span style={{ minWidth: 150 }} className="muted">{ANSWER_LABELS[k] || k}</span>
                          <span style={{ flex: 1, whiteSpace: "pre-wrap" }}>{v}</span>
                          {canApply && (done ? <span className="chip green">Applied</span>
                            : !viewer && <button className="btn sm" disabled={busy === `a${x.id}${k}`}
                              onClick={() => run(`a${x.id}${k}`, () => api(`/links/${x.id}/apply`, { body: { field: k } }), "Saved to the profile").then(onApplied)}>
                              Save to profile{p[k] ? ` (now: ${p[k]})` : ""}</button>)}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              {x.active && !viewer && <button className="btn sm danger" onClick={() => confirm("Turn this link off? The provider will not be able to use it again.") && run(`r${x.id}`, () => api(`/links/${x.id}/revoke`, { method: "POST" }), "Link turned off")}>Turn off</button>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
