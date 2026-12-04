"use client";
import Link from "next/link";
import { useState } from "react";
import { useApi } from "@/lib/api";
import { AddTask } from "@/components/tasks";
import { useApp } from "@/lib/app-context";
import { ErrorBox, fmtDateTime, fmtTime, Loading } from "@/lib/ui";

const TAG: Record<string, string> = { info: "red", submit: "blue", signature: "red", followup: "amber", expiring: "blue", caqh: "teal", recred: "teal", check: "gray", retry: "amber" };

export default function Dashboard() {
  const { user, meta } = useApp();
  const { data, error, reload } = useApi<any>("/dashboard");
  const { data: keys, reload: reloadKeys } = useApi<Record<string, string>>("/tasks/keys");
  const [giving, setGiving] = useState("");
  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Loading />;
  const c: number[] = data.counts;
  const tot = data.total || 1;
  const kpi = (l: string, v: number, color?: string) => (
    <Link className="card kpi" href="/enrollments"><div className="l">{l}</div><div className="v" style={{ color }}>{v}</div></Link>
  );

  return (
    <>
      <div className="pagehead">
        <div><h1>Good day, {user.name.split(" ")[0]}</h1><p className="sub">Here is what needs a person today.</p></div>
        <div className="btns"><Link className="btn" href="/enrollments">Open enrollment board</Link><Link className="btn primary" href="/providers/new">+ Add provider</Link></div>
      </div>
      {data.job_failures?.length > 0 && (
        <div className="banner red" style={{ marginBottom: 14, borderRadius: 10, padding: "10px 14px" }}>
          <b>{data.job_failures.length} automatic job{data.job_failures.length === 1 ? "" : "s"} failed after 3 tries.</b>{" "}
          {data.job_failures.map((f: any) => `${f.job}: ${f.error}`).join("; ")}{" "}
          {user.role === "admin" ? <Link href="/settings">Open the job log in Settings</Link> : "Tell an admin."}
        </div>
      )}
      {data.daily && (
        <section className="card pad" style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 14 }}>
          <span className="chip teal">Daily check</span>
          <div className="grow">{data.daily.text.replace(/^Daily check: /, "")}<div className="small muted">Ran {fmtDateTime(data.daily.at)}. Follow-up emails it drafts wait for your approval.</div></div>
          {data.daily.drafted?.length > 0 && <Link className="btn sm" href="/followups">Review drafts</Link>}
        </section>
      )}
      <section className="grid g5">
        {kpi("Data ready", c[1], "#115E59")}{kpi("Need signature", c[2], "#B91C1C")}{kpi("Ready to submit", c[7] || 0, "#3730A3")}
        {kpi("Waiting on payer", c[3] + c[4], "#1E40AF")}{kpi("Approved", c[5], "#166534")}
      </section>
      <div className="split">
        <section className="card main">
          <div className="head"><h3>Your work queue ({data.queue.length})</h3><span className="small muted">Only items that need a person</span></div>
          <div className="list">
            {data.queue.length ? data.queue.slice(0, 15).map((q: any, i: number) => (
              <div className="item" key={q.key || i} style={{ flexWrap: "wrap" }}>
                <span className={"chip " + TAG[q.kind]} style={{ minWidth: 96, textAlign: "center" }}>{q.label}</span>
                <div className="grow">{q.text}{keys?.[q.key] && <div className="small muted">Task for {keys[q.key]}</div>}</div>
                {!keys?.[q.key] && giving !== q.key && <button className="btn sm" onClick={() => setGiving(q.key)}>Give to…</button>}
                <Link className="btn sm" href={q.href}>Open</Link>
                {giving === q.key && <div style={{ flexBasis: "100%" }}><AddTask key={q.key} title={q.text} link={q.href} providerId={q.pid} sourceKey={q.key} startOpen onCancel={() => setGiving("")} onDone={() => { setGiving(""); reloadKeys(); }} /></div>}
              </div>
            )) : <div className="empty">All clear. Nothing needs you right now.</div>}
            {data.queue.length > 15 && <div className="item small muted">+ {data.queue.length - 15} more</div>}
          </div>
        </section>
        <section className="card aside">
          <div className="head"><h3>Pipeline</h3><span className="small muted">{data.total} enrollments</span></div>
          <div className="pad" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {meta.stage_order.map((i) => [meta.stages[i], i] as const).map(([s, i]) => (
              <div key={s}>
                <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 5 }}><span>{s}</span><b>{c[i]}</b></div>
                <div className="bar"><i style={{ width: (c[i] / tot) * 100 + "%" }} /></div>
              </div>
            ))}
          </div>
        </section>
      </div>
      <div className="grid g2">
        {(["Government", "Commercial"] as const).map((t) => {
          const cc: number[] = data.by_type[t];
          const n = cc.reduce((a, b) => a + b, 0) || 1;
          const names = meta.payers.filter((_, j) => meta.playbooks[j].type === t);
          return (
            <section className="card" key={t}>
              <div className="head"><h3>{t} payers</h3><Link className="small" href="/playbooks">Playbooks</Link></div>
              <div className="pad">
                <div className="small muted" style={{ marginBottom: 8 }}>{names.join(" · ")}</div>
                <div style={{ display: "flex", height: 14, borderRadius: 999, overflow: "hidden", background: "#F1F5F9" }}>
                  {cc.map((v, i) => v ? <i key={i} className={"s" + i} style={{ display: "block", width: (v / n) * 100 + "%" }} title={meta.stages[i] + ": " + v} /> : null)}
                </div>
                <div className="small" style={{ marginTop: 8 }}><b>{cc[5]}</b> of {n} approved · <b>{cc[3] + cc[4]}</b> waiting on payer</div>
              </div>
            </section>
          );
        })}
      </div>
      <div className="grid g2">
        <section className="card">
          <div className="head"><h3>Team workload</h3><Link className="btn sm" href="/tasks">Tasks</Link></div>
          <div className="scroll">
            <table>
              <thead><tr><th>Person</th><th>Open tasks</th><th>Late</th><th>Done this week</th></tr></thead>
              <tbody>
                {data.workload.map((w: any) => (
                  <tr key={w.id}><td><b>{w.name}</b></td><td>{w.open}</td><td>{w.late ? <span className="chip red">{w.late}</span> : 0}</td><td>{w.done_week}</td></tr>
                ))}
                {!data.workload.length && <tr><td colSpan={4} className="empty">No team members yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
        <section className="card">
          <div className="head"><h3>Waiting on the payer 60+ days</h3>{data.slow_count > 0 && <span className="chip amber">{data.slow_count}</span>}</div>
          <div className="list">
            {data.slow.map((x: any) => (
              <div className="item" key={x.href}><div className="grow"><b>{x.provider}</b> <span className="small muted">{x.payer}</span></div>
                <span className="small">{x.days} days</span><Link className="btn sm" href={x.href}>Open</Link></div>
            ))}
            {!data.slow.length && <div className="empty">Nothing has waited 60 days or more.</div>}
            {data.slow_count > data.slow.length && <div className="small muted pad">Showing the {data.slow.length} longest.</div>}
          </div>
        </section>
      </div>
      <section className="card">
        <div className="head"><h3>Recent activity</h3></div>
        <div className="list">
          {data.activity.length ? data.activity.map((a: any, i: number) => (
            <div className="item" key={i}>
              <span className="small muted" style={{ width: 70 }}>{fmtTime(a.at)}</span>
              <b style={{ width: 120 }}>{a.who}</b>
              <div className="grow">{a.what}</div>
              {a.link && <Link className="small" href={a.link}>View</Link>}
            </div>
          )) : <div className="empty">No activity yet.</div>}
        </div>
      </section>
    </>
  );
}
