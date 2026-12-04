"use client";
import Link from "next/link";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { useApp } from "@/lib/app-context";
import { ErrorBox, Loading } from "@/lib/ui";

export default function Enrollments() {
  const { meta, toast } = useApp();
  const { data, error, reload } = useApi<{ payers: number[]; rows: any[] }>("/enrollments");
  const [sf, setSf] = useState("all");
  const [busy, setBusy] = useState(false);

  async function bulk() {
    setBusy(true);
    try {
      const r = await api("/enrollments/prefill-all", { method: "POST" });
      toast(r.count ? `Application data ready for ${r.count} enrollments` : "Nothing left to prepare");
      reload();
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  }

  return (
    <>
      <div className="pagehead">
        <div><h1>Payer enrollments</h1><p className="sub">{data ? `${data.rows.length} providers · ${data.rows.reduce((n, p) => n + p.more.reduce((a: number, l: any[]) => a + l.length, 0), 0)} enrollments.` : ""} Click any status to open it.</p></div>
        <div className="btns">
          <div className="field">
            <select value={sf} onChange={(e) => setSf(e.target.value)} aria-label="Filter by stage">
              <option value="all">All stages</option>
              {meta.stage_order.map((i) => <option key={i} value={i}>{meta.stages[i]}</option>)}
            </select>
          </div>
          <button className="btn primary" disabled={busy} onClick={bulk}>Prepare data for all not started</button>
        </div>
      </div>
      <section className="card">
        <div className="head"><h3>Enrollment matrix</h3><div className="legend">{meta.stage_order.map((i) => <span key={i}><i className={"dot s" + i} />{meta.stages[i]}</span>)}</div></div>
        {error ? <ErrorBox error={error} retry={reload} /> : !data ? <Loading /> : (
          <div className="scroll">
            <table className="matrix" style={{ minWidth: 1000 }}>
              <thead>
                <tr>
                  <th className="p">Provider</th>
                  {data.payers.map((j) => meta.payers[j]).map((y, k) => { const j = data.payers[k]; return (
                    <th key={y}><Link href={"/playbooks/" + j} style={{ color: "inherit" }}>{y}</Link>
                      <div style={{ marginTop: 4 }}><span className={"chip " + (meta.playbooks[j].type === "Government" ? "blue" : "teal")} style={{ fontSize: 10, padding: "2px 6px" }}>{meta.playbooks[j].type === "Government" ? "Gov" : "Comm"}</span></div>
                    </th>
                  ); })}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((p) => (
                  <tr key={p.id}>
                    <td className="p"><Link href={"/providers/" + p.id}><b>{p.name}</b></Link><div className="small muted">{p.specialty}</div></td>
                    {p.more.map((list: any[], k: number) => {
                      const shown = list.filter((e) => sf === "all" || String(e.stage) === sf);
                      return (
                        <td key={data.payers[k]}>
                          {!list.length ? <span className="muted" title="Not a payer for this provider">·</span> : !shown.length ? <span className="muted">·</span> : (
                            <div style={{ display: "flex", flexDirection: "column", gap: 4, alignItems: "flex-start" }}>
                              {shown.map((e) => (
                                <Link key={e.state} className={"chip s" + e.stage} href={e.href} title={(e.state ? e.state + " enrollment. " : "") + (e.denied ? "Previously denied" : "")}>
                                  {e.state && <b>{e.state} </b>}{meta.stages[e.stage]}{e.denied ? " ✕" : ""}
                                </Link>
                              ))}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {!data.rows.length && <tr><td colSpan={data.payers.length + 1} className="empty">No providers yet.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
