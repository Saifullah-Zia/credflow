"use client";
import Link from "next/link";
import { useApi } from "@/lib/api";
import { useApp } from "@/lib/app-context";
import { TypeChip, VerChip } from "@/lib/ui";

export default function Playbooks() {
  const { meta } = useApp();
  const { data } = useApi<{ payers: number[]; rows: any[] }>("/enrollments");
  const inProgress = (j: number) => {
    const k = data ? data.payers.indexOf(j) : -1;
    return k < 0 ? 0 : data!.rows.filter((p) => p.cells[k] && p.cells[k].stage > 0 && p.cells[k].stage < 5).length;
  };
  const group = (t: string) => meta.payers.map((y, j) => ({ y, j })).filter((x) => meta.playbooks[x.j].type === t);
  const card = (x: { y: string; j: number }) => {
    const b = meta.playbooks[x.j];
    return (
      <Link key={x.j} className="card pad" href={"/playbooks/" + x.j} style={{ textDecoration: "none", color: "inherit", display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}><h3>{x.y}</h3><TypeChip type={b.type} /></div>
        <div className="small muted">{b.channel}</div>
        <div className="small">Timeline: {b.timeline}</div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}><VerChip verified={b.verified} /><span className="small muted">{inProgress(x.j)} in progress</span></div>
      </Link>
    );
  };
  return (
    <>
      <div className="pagehead"><div><h1>Payer playbooks</h1><p className="sub">How each payer is enrolled: where to submit, which forms, which documents, and who does each step.</p></div></div>
      <h2>Government</h2><div className="grid g3">{group("Government").map(card)}</div>
      <h2>Commercial</h2><div className="grid g4">{group("Commercial").map(card)}</div>
      <section className="card pad small muted">Playbooks marked “Confirm with your team” are starting templates. Rules differ by state and plan, so your specialists should review them once before go-live. To change a playbook, edit <code>backend/app/payers.py</code>.</section>
    </>
  );
}
