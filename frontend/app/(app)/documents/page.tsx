"use client";
import { useState } from "react";
import { DocRow } from "@/components/docs";
import { useApi } from "@/lib/api";
import { ErrorBox, Loading } from "@/lib/ui";

export default function Documents() {
  const [pf, setPf] = useState("");
  const { data: providers } = useApi<any[]>("/providers");
  const { data, error, reload } = useApi<any[]>("/documents" + (pf ? "?provider_id=" + pf : ""));
  return (
    <>
      <div className="pagehead">
        <div><h1>Document vault</h1><p className="sub">Every file is encrypted on the server. Opening a file is written to the audit log. Upload new files from a provider's Documents tab.</p></div>
        <div className="field">
          <select value={pf} onChange={(e) => setPf(e.target.value)} aria-label="Filter by provider">
            <option value="">All providers</option>
            {(providers || []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      </div>
      <section className="card">
        {error ? <ErrorBox error={error} retry={reload} /> : !data ? <Loading /> : (
          <div className="scroll">
            <table>
              <thead><tr><th>Provider</th><th>Document</th><th>Number</th><th>Expires</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {data.map((d) => <DocRow key={d.id} d={d} onChange={reload} showProvider />)}
                {!data.length && <tr><td colSpan={6} className="empty">No documents yet.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
