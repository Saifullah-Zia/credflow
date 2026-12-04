"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { useApp, useCrumbs } from "@/lib/app-context";
import { fmtDate, StageChip, TypeChip, VerChip } from "@/lib/ui";

const TEXTS: [string, string][] = [["channel", "Where to submit"], ["portal", "Portal or address"], ["timeline", "Typical timeline"], ["followup", "Follow-up advice"], ["recred", "Renewal / revalidation"], ["contacts", "Contacts (phone, email)"], ["special", "Special requirements"], ["specialty_notes", "Specialty notes"]];
const LISTS: [string, string][] = [["prereq", "Before you start"], ["forms", "Forms"], ["docs", "Documents needed"], ["steps", "Workflow steps"]];

export default function Playbook() {
  const { j: js } = useParams<{ j: string }>();
  const j = +js;
  const { meta, user, reloadMeta } = useApp();
  const [editing, setEditing] = useState(false);
  const states = useApi<any[]>(`/playbooks/${js}/states`);
  const { data } = useApi<{ payers: number[]; rows: any[] }>("/enrollments");
  const k = data ? data.payers.indexOf(j) : -1;
  const mine = k < 0 ? [] : data!.rows.filter((p) => p.cells[k]);
  const b = meta.playbooks[j];
  useCrumbs(<><Link href="/playbooks">Payer playbooks</Link> / {meta.payers[j] || "Not found"}</>, js);
  if (!b) return <div className="card empty">Playbook not found. <Link href="/playbooks">Back</Link></div>;
  const li = (a: string[]) => <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>{a.map((x) => <li key={x}>{x}</li>)}</ul>;
  const ownerChip = (w: string) => (w === "AI" ? "teal" : w === "Provider" ? "amber" : "blue");

  return (
    <>
      <div className="pagehead">
        <div><h1>{meta.payers[j]} playbook</h1><p className="sub"><TypeChip type={b.type} /> <VerChip verified={b.verified} />
          {b.verified && <> {b.stale ? <span className="chip amber">Checked over a year ago: check again</span> : <span className="small muted">Checked {fmtDate(b.verified_on)} by {b.verified_by}</span>}</>}
          {b.source && <span className="small muted"> · Source: {b.source}</span>}
          {b.edited && <span className="small muted"> · Last changed by {b.updated_by} {fmtDate(b.updated_at)}</span>}</p></div>
        <div className="btns">
          {user.role === "admin" && !editing && <button className="btn primary" onClick={() => setEditing(true)}>Edit playbook</button>}
          <Link className="btn" href="/playbooks">← All playbooks</Link>
        </div>
      </div>
      {editing && <Editor j={j} b={b} done={async (changed) => { setEditing(false); if (changed) await reloadMeta(); }} />}
      {(b.contacts || b.special || b.specialty_notes) && (
        <section className="card pad" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {b.contacts && <div><b>Contacts:</b> <span style={{ whiteSpace: "pre-wrap" }}>{b.contacts}</span></div>}
          {b.special && <div><b>Special requirements:</b> <span style={{ whiteSpace: "pre-wrap" }}>{b.special}</span></div>}
          {b.specialty_notes && <div><b>Specialty notes:</b> <span style={{ whiteSpace: "pre-wrap" }}>{b.specialty_notes}</span></div>}
        </section>
      )}
      <div className="grid g3">
        {[["Where to submit", b.channel + ": " + b.portal], ["Typical timeline", b.timeline], ["Follow-up & renewal", b.followup + ". " + b.recred]].map((x) => (
          <div className="card pad" key={x[0]}><div className="small muted">{x[0]}</div><b style={{ display: "block", marginTop: 6, lineHeight: 1.5 }}>{x[1]}</b></div>
        ))}
      </div>
      {j === 1 && (
        <section className="card">
          <div className="head"><h3>State Medicaid portals</h3></div>
          <div className="list">{Object.entries(meta.medicaid_states).map(([k, v]) => <div className="item" key={k}><b style={{ width: 40 }}>{k}</b><div className="grow">{v[0]}: <span className="muted">{v[1]}</span></div></div>)}</div>
        </section>
      )}
      <section className="card">
        <div className="head"><h3>Workflow</h3></div>
        <div className="list">
          {b.steps.map((s, i) => (
            <div className="item" key={i}>
              <div style={{ width: 28, height: 28, borderRadius: "50%", background: "var(--brandSoft)", color: "var(--brand)", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700 }}>{i + 1}</div>
              <div className="grow">{s}</div><span className={"chip " + ownerChip(meta.step_owners[i])}>{meta.step_owners[i]}</span>
            </div>
          ))}
        </div>
      </section>
      <section className="card">
        <div className="head"><h3>How to apply</h3><span className="small muted">State-specific portals show on each provider's enrollment page</span></div>
        <div className="pad" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {(meta.payer_links?.[j] || []).length > 0 && <div className="btns">{meta.payer_links[j].map((l) => <a key={l.url} className="btn sm" href={l.url} target="_blank" rel="noreferrer">{l.label} ↗</a>)}</div>}
          <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.6 }}>{(meta.apply_steps?.[j] || []).map((x, i) => <li key={i}>{x}</li>)}</ol>
        </div>
      </section>
      <div className="grid g3">
        <section className="card"><div className="head"><h3>Before you start</h3></div><div className="pad">{li(b.prereq)}</div></section>
        <section className="card"><div className="head"><h3>Forms</h3></div><div className="pad">{li(b.forms)}</div></section>
        <section className="card"><div className="head"><h3>Documents needed</h3></div><div className="pad">{li(b.docs)}</div></section>
      </div>
      <StateNotes j={j} rows={states.data} reload={states.reload} admin={user.role === "admin"} />
      <section className="card">
        <div className="head"><h3>Providers in this playbook</h3></div>
        <div className="list">
          {mine.map((p) => (
            <div className="item" key={p.id}><b style={{ width: 200 }}>{p.name}</b><div className="grow"><StageChip stage={p.cells[k].stage} stages={meta.stages} /></div><Link className="btn sm" href={p.cells[k].href}>Open</Link></div>
          ))}
          {data && !mine.length && <div className="empty">No provider has this payer yet. Add it on a provider's Enrollments tab.</div>}
        </div>
      </section>
    </>
  );
}

function Editor({ j, b, done }: { j: number; b: any; done: (changed: boolean) => void }) {
  const { toast } = useApp();
  const [d, setD] = useState<Record<string, any>>(() => ({
    ...Object.fromEntries(TEXTS.map(([k]) => [k, b[k] || ""])),
    ...Object.fromEntries(LISTS.map(([k]) => [k, (b[k] || []).join("\n")])),
    followup_days: b.followup_days || 30,
  }));
  const [source, setSource] = useState(b.source || "");
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    const data: Record<string, any> = { followup_days: +d.followup_days };
    TEXTS.forEach(([k]) => { data[k] = d[k]; });
    LISTS.forEach(([k]) => { data[k] = String(d[k]).split("\n").map((x) => x.trim()).filter(Boolean); });
    try { await api(`/playbooks/${j}`, { method: "PUT", body: { data, source, verified } }); toast("Playbook saved"); done(true); }
    catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  }
  return (
    <section className="card">
      <div className="head"><h3>Edit playbook</h3><span className="small muted">Changes apply right away for the whole team</span></div>
      <div className="pad grid g2">
        {TEXTS.map(([k, l]) => (
          <div className="field" key={k}><label htmlFor={"pb" + k}>{l}</label>
            <textarea id={"pb" + k} rows={2} value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} /></div>
        ))}
        {LISTS.map(([k, l]) => (
          <div className="field" key={k}><label htmlFor={"pb" + k}>{l} <span className="muted">(one per line)</span></label>
            <textarea id={"pb" + k} rows={5} value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} /></div>
        ))}
        <div className="field"><label htmlFor="pbfd">Draft a follow-up after (days)</label>
          <input id="pbfd" type="number" min={1} max={120} value={d.followup_days} onChange={(e) => setD({ ...d, followup_days: e.target.value })} /></div>
        <div className="field"><label htmlFor="pbsrc">Where you checked this</label>
          <input id="pbsrc" value={source} onChange={(e) => setSource(e.target.value)} placeholder="Payer website address, or who you called and when" /></div>
        <label className="small" style={{ display: "flex", gap: 8, alignItems: "center", gridColumn: "1 / -1" }}>
          <input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} /> I checked this with the payer today (marks it verified; needs a source)</label>
      </div>
      <div className="pad btns" style={{ paddingTop: 0 }}>
        <button className="btn primary" disabled={busy || (verified && !source.trim())} onClick={save}>Save</button>
        <button className="btn" onClick={() => done(false)}>Cancel</button>
      </div>
    </section>
  );
}

function StateNotes({ j, rows, reload, admin }: { j: number; rows: any[] | null; reload: () => void; admin: boolean }) {
  const { toast } = useApp();
  const [edit, setEdit] = useState<any>(null);
  async function save() {
    try {
      await api(`/playbooks/${j}`, { method: "PUT", body: { state: edit.state, data: { note: edit.text }, source: edit.source, verified: edit.verify } });
      toast("State note saved"); setEdit(null); reload();
    } catch (e: any) { toast(e.message, true); }
  }
  if (!rows) return null;
  if (!rows.length && !admin) return null;
  return (
    <section className="card">
      <div className="head"><h3>State notes</h3>{admin && !edit && <button className="btn sm" onClick={() => setEdit({ state: "", text: "", source: "", verify: false, isNew: true })}>Add state note</button>}</div>
      {edit && (
        <div className="pad grid g4" style={{ alignItems: "end" }}>
          <div className="field"><label htmlFor="snst">State</label><input id="snst" maxLength={2} disabled={!edit.isNew} value={edit.state} onChange={(e) => setEdit({ ...edit, state: e.target.value.toUpperCase() })} placeholder="MD" /></div>
          <div className="field" style={{ gridColumn: "span 3" }}><label htmlFor="sntx">Note</label><input id="sntx" value={edit.text} onChange={(e) => setEdit({ ...edit, text: e.target.value })} /></div>
          <div className="field" style={{ gridColumn: "span 2" }}><label htmlFor="snsrc">Where you checked this</label><input id="snsrc" value={edit.source} onChange={(e) => setEdit({ ...edit, source: e.target.value })} /></div>
          <label className="small" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={edit.verify} onChange={(e) => setEdit({ ...edit, verify: e.target.checked })} /> Checked today</label>
          <div className="btns"><button className="btn primary" disabled={edit.state.length !== 2 || !edit.text.trim() || (edit.verify && !edit.source.trim())} onClick={save}>Save</button><button className="btn" onClick={() => setEdit(null)}>Cancel</button></div>
        </div>
      )}
      <div className="list">
        {rows.map((n) => (
          <div className="item" key={n.state}>
            <b style={{ width: 40 }}>{n.state}</b>
            <div className="grow">{n.text}{n.source && <div className="small muted">Source: {n.source}</div>}</div>
            {n.verified ? <span className={"chip " + (n.stale ? "amber" : "green")}>{n.stale ? "Check again" : "Checked " + fmtDate(n.verified_on)}</span> : <span className="chip gray">Not verified</span>}
            {admin && <button className="btn sm" onClick={() => setEdit({ state: n.state, text: n.text, source: n.source || "", verify: false })}>Edit</button>}
          </div>
        ))}
        {!rows.length && <div className="empty">No state notes yet.</div>}
      </div>
    </section>
  );
}
