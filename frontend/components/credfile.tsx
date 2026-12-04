"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { useApp } from "@/lib/app-context";

const ST: Record<string, [string, string]> = {
  ok: ["green", "✓ Done"], warn: ["amber", "! Review"], bad: ["red", "✕ Missing / problem"], todo: ["gray", "To do"], na: ["blue", "Not needed"],
};
const monthText = (m: string) => (m ? new Date(m + "-15").toLocaleDateString("en-US", { month: "short", year: "numeric" }) : "Present");

/** The 10-item credentialing file with live status. */
export function ChecklistTab({ p, go, reload }: { p: any; go: (tab: string) => void; reload: () => void }) {
  const { toast } = useApp();
  const s = p.file_summary;
  const lic = p.documents.find((d: any) => d.doc_type === "State medical license");
  async function record(result: "active" | "problem") {
    let result_text = "";
    if (result === "problem") {
      result_text = prompt("What does the state board show? (e.g. probation, restriction, expired)") || "";
      if (!result_text.trim()) return;
    }
    try { await api(`/providers/${p.id}/license-verified`, { body: { result, result_text } }); toast("State board check recorded"); reload(); } catch (e: any) { toast(e.message, true); }
  }
  return (
    <>
      <div className="pad" style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <b style={{ fontSize: 18 }}>{s.done} of {s.total} complete</b>
        {s.ready ? <span className="chip green">Ready to submit</span> : <span className="chip amber">{s.bad + s.todo} item{s.bad + s.todo === 1 ? "" : "s"} block submission</span>}
        {s.warn > 0 && <span className="chip amber">{s.warn} to review</span>}
        <div className="bar" style={{ width: 200 }}><i style={{ width: (s.done / s.total) * 100 + "%" }} /></div>
      </div>
      <div className="scroll">
        <table>
          <thead><tr><th>Document / requirement</th><th>Details</th><th>Where it is used</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {p.checklist.map((i: any) => (
              <tr key={i.key}>
                <td><b>{i.item}</b></td>
                <td className="small">{i.details}</td>
                <td className="small">{i.used}</td>
                <td style={{ maxWidth: 380 }}><span className={"chip " + ST[i.status][0]}>{ST[i.status][1]}</span><div className="small" style={{ marginTop: 4 }}>{i.text}</div></td>
                <td><div className="btns">{i.tab !== "checklist" && <button className="btn sm" onClick={() => go(i.tab)}>Open</button>}
                  {i.link && <a className="btn sm" href={i.link.url} target="_blank" rel="noreferrer" title={i.link.label}>Website ↗</a>}</div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="pad" style={{ borderTop: "1px solid var(--line)" }}>
        <h3 style={{ marginBottom: 6 }}>State license: active and unrestricted?</h3>
        <p className="small muted" style={{ margin: "0 0 10px" }}>
          Look the license up on the {p.state || "state"} medical / nursing board's license verification site{p.checklist.find((x: any) => x.key === "license")?.link && <> (<a href={p.checklist.find((x: any) => x.key === "license").link.url} target="_blank" rel="noreferrer">open it ↗</a>)</>} and record what it shows. This is the primary source check payers expect.
          {p.license_verified && <> Last check: <b>{p.license_verified.result === "active" ? "Active, unrestricted" : p.license_verified.result_text}</b>: {p.license_verified.by}, {p.license_verified.on} (license {p.license_verified.number}).</>}
        </p>
        <div className="btns">
          <button className="btn" disabled={!lic} onClick={() => record("active")}>Record: active &amp; unrestricted</button>
          <button className="btn danger" disabled={!lic} onClick={() => record("problem")}>Record a problem</button>
          {!lic && <span className="small muted">Upload the state license first.</span>}
        </div>
      </div>
    </>
  );
}

type Work = { id?: number; kind: string; organization: string; role: string; location: string; start: string; end: string; note: string };
const NEW: Work = { kind: "job", organization: "", role: "", location: "", start: "", end: "", note: "" };

/** 5-year work history with gap detection. */
export function WorkHistoryTab({ p, setP }: { p: any; setP: (p: any) => void }) {
  const { toast } = useApp();
  const [f, setF] = useState<Work | null>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!f) return;
    setBusy(true);
    try {
      const { id, ...body } = f;
      setP(await api(id ? `/work-history/${id}` : `/providers/${p.id}/work-history`, { method: id ? "PATCH" : "POST", body }));
      setF(null); toast("Saved");
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  }
  async function del(w: any) {
    if (!confirm("Delete this entry?")) return;
    try { setP(await api(`/work-history/${w.id}`, { method: "DELETE" })); } catch (e: any) { toast(e.message, true); }
  }
  const set = (k: keyof Work) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f!, [k]: e.target.value });
  return (
    <>
      <div className="pad">
        <p className="small muted" style={{ margin: 0 }}>Payers and CAQH want the last 5 years, month and year, with no gap over 30 days left unexplained. Include training, locum work and time off.</p>
        {p.work_gaps.length > 0 && (
          <div style={{ marginTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
            {p.work_gaps.map((g: any, i: number) => (
              <div key={i} className="item" style={{ background: "#FEF2F2", borderRadius: 10, padding: "10px 12px", display: "flex", gap: 10, alignItems: "center" }}>
                <span className="chip red">Gap</span>
                <div className="grow"><b>{monthText(g.start.slice(0, 7))} to {g.open ? "today" : monthText(g.end.slice(0, 7))}</b> <span className="small muted">· {g.days} days not covered</span></div>
                <button className="btn sm" onClick={() => setF({ ...NEW, kind: "gap", start: g.start.slice(0, 7), end: g.open ? "" : g.end.slice(0, 7) })}>Explain this gap</button>
              </div>
            ))}
          </div>
        )}
        {!p.work_gaps.length && p.work_history.length > 0 && <div style={{ marginTop: 10 }}><span className="chip green">No unexplained gaps in the last 5 years</span></div>}
      </div>
      {f ? (
        <div className="pad" style={{ borderTop: "1px solid var(--line)" }}>
          <div className="grid g3">
            <div className="field"><label htmlFor="wk">Type</label><select id="wk" value={f.kind} onChange={set("kind")}><option value="job">Job / practice / training</option><option value="gap">Gap (time off, explained)</option></select></div>
            <div className="field"><label htmlFor="ws2">From (month)</label><input id="ws2" type="month" value={f.start} onChange={set("start")} /></div>
            <div className="field"><label htmlFor="we2">To (month, empty = current)</label><input id="we2" type="month" value={f.end} onChange={set("end")} /></div>
            {f.kind === "job" ? (<>
              <div className="field"><label htmlFor="wo">Employer / practice *</label><input id="wo" value={f.organization} onChange={set("organization")} /></div>
              <div className="field"><label htmlFor="wr">Position</label><input id="wr" value={f.role} onChange={set("role")} placeholder="Psychiatric NP" /></div>
              <div className="field"><label htmlFor="wl">City, state</label><input id="wl" value={f.location} onChange={set("location")} /></div>
            </>) : (
              <div className="field" style={{ gridColumn: "span 3" }}><label htmlFor="wn2">Explanation *</label><textarea id="wn2" rows={2} value={f.note} onChange={set("note")} placeholder="e.g. Parental leave; relocation from NY to VA; preparing for board exam" /></div>
            )}
          </div>
          <div className="btns" style={{ marginTop: 12 }}>
            <button className="btn" onClick={() => setF(null)}>Cancel</button>
            <button className="btn primary" disabled={busy} onClick={save}>Save</button>
          </div>
        </div>
      ) : (
        <div className="pad btns" style={{ paddingTop: 0 }}><button className="btn primary" onClick={() => setF({ ...NEW })}>+ Add job</button><button className="btn" onClick={() => setF({ ...NEW, kind: "gap" })}>+ Add explained gap</button></div>
      )}
      <div className="scroll">
        <table>
          <thead><tr><th>From</th><th>To</th><th>Employer / explanation</th><th>Position</th><th>Location</th><th></th></tr></thead>
          <tbody>
            {p.work_history.map((w: any) => (
              <tr key={w.id}>
                <td>{monthText(w.start)}</td><td>{monthText(w.end)}</td>
                <td>{w.kind === "gap" ? <><span className="chip gray">Gap</span> {w.note}</> : <b>{w.organization}</b>}</td>
                <td>{w.role || "Not added"}</td><td>{w.location || "Not added"}</td>
                <td><div className="btns"><button className="btn sm" onClick={() => setF({ ...w })}>Edit</button><button className="btn sm danger" onClick={() => del(w)}>Delete</button></div></td>
              </tr>
            ))}
            {!p.work_history.length && <tr><td colSpan={6} className="empty">No work history yet. Copy it from the CV, newest first.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Standard disclosure / attestation questions. */
export function DisclosuresTab({ p, setP }: { p: any; setP: (p: any) => void }) {
  const { meta, toast } = useApp();
  const [prescribes, setPrescribes] = useState<boolean | null>(p.disclosures.prescribes);
  const [ans, setAns] = useState<Record<string, { answer: string; explanation: string }>>(p.disclosures.answers || {});
  const [busy, setBusy] = useState(false);
  async function save(confirm: boolean) {
    setBusy(true);
    try { setP(await api(`/providers/${p.id}/disclosures`, { method: "PUT", body: { prescribes, answers: ans, confirm } })); toast(confirm ? "Answers confirmed" : "Saved"); }
    catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  }
  const setA = (k: string, v: Partial<{ answer: string; explanation: string }>) => setAns({ ...ans, [k]: { ...{ answer: "", explanation: "" }, ...ans[k], ...v } });
  return (
    <div className="pad" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <p className="small muted" style={{ margin: 0 }}>Go through these with the provider. They are the same questions CAQH and payers ask; every "yes" needs a short written explanation. A "yes" does not stop enrollment, but a missing or inconsistent answer does.</p>
      <div className="card pad">
        <b>Does the provider prescribe controlled substances?</b>
        <div className="btns" style={{ marginTop: 8 }}>
          {[[true, "Yes: DEA (and state CDS where required) needed"], [false, "No: does not prescribe"]].map(([v, l]) => (
            <label key={String(v)} className="btn sm" style={{ background: prescribes === v ? "var(--brandSoft)" : undefined }}><input type="radio" checked={prescribes === v} onChange={() => setPrescribes(v as boolean)} /> {l as string}</label>
          ))}
        </div>
      </div>
      {meta.disclosure_questions.map(([k, q], i) => (
        <div className="card pad" key={k}>
          <div style={{ display: "flex", gap: 12, justifyContent: "space-between", flexWrap: "wrap" }}>
            <b style={{ flex: 1, minWidth: 260 }}>{i + 1}. {q}</b>
            <div className="btns">
              {["no", "yes"].map((v) => (
                <label key={v} className="btn sm" style={{ background: ans[k]?.answer === v ? (v === "yes" ? "#FEF3C7" : "var(--brandSoft)") : undefined }}>
                  <input type="radio" name={"q" + k} checked={ans[k]?.answer === v} onChange={() => setA(k, { answer: v })} /> {v === "yes" ? "Yes" : "No"}
                </label>
              ))}
            </div>
          </div>
          {ans[k]?.answer === "yes" && (
            <div className="field" style={{ marginTop: 10 }}><label htmlFor={"x" + k}>Explanation (dates, what happened, outcome)</label>
              <textarea id={"x" + k} rows={3} value={ans[k]?.explanation || ""} onChange={(e) => setA(k, { explanation: e.target.value })} /></div>
          )}
        </div>
      ))}
      <div className="btns">
        <button className="btn" disabled={busy} onClick={() => save(false)}>Save draft</button>
        <button className="btn primary" disabled={busy} onClick={() => save(true)}>Save &amp; confirm answers with provider</button>
        {p.disclosures.attested_on && <span className="small muted">Confirmed by {p.disclosures.attested_by} on {p.disclosures.attested_on}</span>}
      </div>
    </div>
  );
}
