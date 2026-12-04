"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useApi } from "@/lib/api";
import { useApp } from "@/lib/app-context";
import { ErrorBox, ExpChip, Loading } from "@/lib/ui";

export default function Providers() {
  const router = useRouter();
  const { meta } = useApp();
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [archived, setArchived] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 250);
    return () => clearTimeout(t);
  }, [q]);
  const { data, error, reload } = useApi<any[]>("/providers?q=" + encodeURIComponent(debounced) + (archived ? "&archived=true" : ""));

  return (
    <>
      <div className="pagehead">
        <div><h1>{archived ? "Archived providers" : "Providers"}</h1><p className="sub">{data ? data.length : "…"} {archived ? "archived. Open one to restore it." : "providers · master profiles built from uploaded documents"}</p></div>
        <Link className="btn primary" href="/providers/new">+ Add provider</Link>
      </div>
      <section className="card">
        <div className="head">
          <div className="field" style={{ flex: 1, maxWidth: 340 }}>
            <input placeholder="Search name, specialty, NPI, state" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search providers" />
          </div>
          <div className="btns">
            <button className={"btn sm" + (!archived ? " primary" : "")} onClick={() => setArchived(false)}>Active</button>
            <button className={"btn sm" + (archived ? " primary" : "")} onClick={() => setArchived(true)}>Archived</button>
          </div>
        </div>
        {error ? <ErrorBox error={error} retry={reload} /> : !data ? <Loading /> : (
          <div className="scroll">
            <table>
              <thead><tr><th>Provider</th><th>NPI</th><th>State</th><th>Enrollments approved</th><th>Next expiry</th><th></th></tr></thead>
              <tbody>
                {data.map((p) => (
                  <tr key={p.id} className="click" onClick={() => router.push("/providers/" + p.id)}>
                    <td><b>{p.name}</b><div className="small muted">{p.specialty}{p.group_name ? " · " + p.group_name : ""}</div></td>
                    <td>{p.npi || "Not added"} {p.npi_check_result && p.npi_check_result !== "ok" && <span className={"chip " + (p.npi_check_result === "bad" ? "red" : "amber")} title="NPPES check">{p.npi_check_result === "bad" ? "✕ NPPES" : "! NPPES"}</span>}</td>
                    <td>{p.state || "Not added"}</td>
                    <td><div style={{ display: "flex", alignItems: "center", gap: 8 }}><div className="bar" style={{ width: 90 }}><i style={{ width: (p.enrollments ? (p.approved / p.enrollments) * 100 : 0) + "%" }} /></div>{p.approved} / {p.enrollments}</div></td>
                    <td>{p.next_expiry ? <>{p.next_expiry.doc_type} <ExpChip days={p.next_expiry.days_left} /></> : "Not added"}</td>
                    <td><Link className="btn sm" href={"/providers/" + p.id} onClick={(e) => e.stopPropagation()}>Open</Link></td>
                  </tr>
                ))}
                {!data.length && <tr><td colSpan={6} className="empty">{debounced ? "No providers match your search." : "No providers yet. Click + Add provider."}</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
