"use client";
import { useState } from "react";
import { useApi } from "@/lib/api";
import { useApp } from "@/lib/app-context";
import { money } from "@/lib/ui";

export default function Costs() {
  const { meta } = useApp();
  const { data: usage } = useApi<any>("/ai-usage");
  const [c, setC] = useState({ prov: 5, pay: 10, model: meta.settings.ai_model || "sonnet" });
  const m = meta.models[c.model];
  const apps = c.prov * c.pay;
  const cost = (i: number, o: number) => (i * m.in + o * m.out) / 1e6;
  const docs = cost(c.prov * 1e5, c.prov * 2e3), fu = cost(apps * 2 * 1e3, apps * 2 * 4e2);
  const months: any[] = usage?.months || [];
  const max = Math.max(1, ...months.map((x) => x.cost));

  return (
    <>
      <div className="pagehead"><div><h1>AI cost & usage</h1><p className="sub">Real spend on Claude, recorded for every AI call, plus an estimator for planning.</p></div></div>
      <section className="grid g4">
        <div className="card kpi"><div className="l">This month</div><div className="v">{money(usage?.this_month || 0)}</div></div>
        <div className="card kpi"><div className="l">All time</div><div className="v">{money(usage?.total || 0)}</div></div>
        <div className="card kpi"><div className="l">AI calls</div><div className="v">{usage?.calls ?? 0}</div></div>
        <div className="card kpi"><div className="l">Current model</div><div className="v" style={{ fontSize: 18 }}>{meta.ai_live ? meta.model_name : "Demo mode: $0"}</div></div>
      </section>
      <div className="split">
        <section className="card main">
          <div className="head"><h3>AI spend by month</h3></div>
          {months.length ? (
            <div className="pad" style={{ display: "flex", gap: 18, alignItems: "flex-end", height: 200 }}>
              {months.map((u) => (
                <div key={u.month} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 6, height: "100%", justifyContent: "flex-end" }}>
                  <b className="small">{money(u.cost)}</b>
                  <div style={{ width: "100%", maxWidth: 56, height: (u.cost / max) * 100 + "%", minHeight: 2, background: "var(--brand)", borderRadius: "6px 6px 0 0" }} />
                  <span className="small muted">{u.month}</span>
                </div>
              ))}
            </div>
          ) : <div className="empty">No AI calls yet.{!meta.ai_live && " Demo mode makes no paid calls."}</div>}
        </section>
        <section className="card aside">
          <div className="head"><h3>By task</h3></div>
          <div className="list">
            {(usage?.purposes || []).map((p: any) => <div className="item" key={p.purpose}><div className="grow">{p.purpose}</div><span className="small muted">{p.calls} calls</span><b>{money(p.cost)}</b></div>)}
            {!usage?.purposes?.length && <div className="empty">Nothing yet.</div>}
          </div>
        </section>
      </div>
      <section className="card">
        <div className="head"><h3>Cost estimator</h3></div>
        <div className="pad grid g3">
          <div className="field"><label htmlFor="cp">New providers</label><input id="cp" type="number" min={1} value={c.prov} onChange={(e) => setC({ ...c, prov: Math.max(1, +e.target.value || 1) })} /></div>
          <div className="field"><label htmlFor="cy">Payers per provider</label><input id="cy" type="number" min={1} value={c.pay} onChange={(e) => setC({ ...c, pay: Math.max(1, +e.target.value || 1) })} /></div>
          <div className="field"><label htmlFor="cm">AI model</label>
            <select id="cm" value={c.model} onChange={(e) => setC({ ...c, model: e.target.value })}>
              {Object.entries(meta.models).map(([k, v]) => <option key={k} value={k}>{v.name} (${v.in} / ${v.out} per M tokens)</option>)}
            </select>
          </div>
        </div>
        <div className="pad grid g3" style={{ paddingTop: 0 }}>
          <div className="card kpi" style={{ background: "var(--soft)" }}><div className="l">Document reading</div><div className="v" style={{ fontSize: 20 }}>{money(docs)}</div></div>
          <div className="card kpi" style={{ background: "var(--soft)" }}><div className="l">Follow-up emails</div><div className="v" style={{ fontSize: 20 }}>{money(fu)}</div></div>
          <div className="card kpi" style={{ background: "var(--brandSoft)" }}><div className="l">Estimated AI total</div><div className="v" style={{ color: "var(--brand)" }}>{money(docs + fu)}</div><div className="small muted">{apps} enrollments</div></div>
        </div>
        <p className="pad small muted" style={{ margin: 0, paddingTop: 0 }}>Assumptions: about 100k tokens of documents per provider; about 2 follow-up drafts per enrollment. Pre-filling forms uses no AI (it copies from the master profile). Hosting and storage are extra.</p>
      </section>
    </>
  );
}
