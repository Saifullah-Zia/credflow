"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useApi } from "@/lib/api";
import { useApp, useCrumbs } from "@/lib/app-context";
import { StageChip, TypeChip, VerChip } from "@/lib/ui";

export default function Playbook() {
  const { j: js } = useParams<{ j: string }>();
  const j = +js;
  const { meta } = useApp();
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
        <div><h1>{meta.payers[j]} playbook</h1><p className="sub"><TypeChip type={b.type} /> <VerChip verified={b.verified} /></p></div>
        <Link className="btn" href="/playbooks">← All playbooks</Link>
      </div>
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
