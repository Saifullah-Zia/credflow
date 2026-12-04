import { useEffect, useState } from "react";
import { api } from "../shared/api";
import type { ProviderRow } from "../shared/types";
import type { FieldsData } from "./Main";

const STATUS: [string, string][] = [["", "Any status"], ["open", "Has open applications"], ["waiting", "Waiting on a payer"], ["approved", "Has approvals"]];

export function ProviderPicker({ provider, onPick, data, enrState, onState, restricted, recent, onRecent }: {
  provider: ProviderRow | null; onPick: (p: ProviderRow | null) => void; data: FieldsData | null;
  enrState: string; onState: (s: string) => void; restricted: boolean; recent: ProviderRow[]; onRecent: (p: ProviderRow) => void;
}) {
  const [q, setQ] = useState("");
  const [f, setF] = useState({ state: "", specialty: "", group: "", status: "" });
  const [more, setMore] = useState(false);
  const [rows, setRows] = useState<ProviderRow[] | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (provider) return;
    const t = setTimeout(() => {
      api.providers({ q, ...f }).then((r) => { setRows(r); setErr(""); }, (e) => setErr(e.message));
    }, 250);
    return () => clearTimeout(t);
  }, [q, f, provider]);

  if (provider) {
    const states = [...new Set((data?.enrollments || []).map((e) => e.state).filter(Boolean)), provider.state].filter(Boolean);
    return (
      <section className="prov" aria-label="Selected provider">
        {recent.filter((r) => r.id !== provider.id).length > 0 && (
          <div className="row wrapx small" style={{ marginBottom: 6 }} aria-label="Recent providers">
            <span className="muted">Switch to:</span>
            {recent.filter((r) => r.id !== provider.id).slice(0, 3).map((r) => (
              <button key={r.id} className="btn sm" onClick={() => onRecent(r)} title={`NPI ${r.npi || "not added"}`}>{shortName(r.name)}</button>
            ))}
          </div>
        )}
        <div className="row">
          <div className="grow"><b>{provider.name}</b>
            <div className="small muted">NPI {provider.npi || "Not added"} · {provider.specialty || "No specialty"}{provider.group ? ` · ${provider.group}` : ""}</div></div>
          <button className="btn sm" onClick={() => onPick(null)}>Change</button>
        </div>
        {!data && <div className="small muted" style={{ marginTop: 6 }}>Loading values…</div>}
        {data && (
          <div className="row small" style={{ marginTop: 6 }}>
            <label htmlFor="enr" className="muted">Enrollment state</label>
            <select id="enr" value={enrState} onChange={(e) => onState(e.target.value)} style={{ width: 90, height: 26 }}>
              {[...new Set(states)].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <span className="muted" title="Applications use this state's license and details">{data.filled_count} values on file, {data.missing_count} not added</span>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="card" aria-label="Choose a provider">
      <h3>Choose a provider</h3>
      {recent.length > 0 && !q && (
        <div style={{ marginBottom: 8 }} aria-label="Recent providers">
          <div className="small muted" style={{ marginBottom: 4 }}>Recent</div>
          <div className="row wrapx">{recent.map((r) => <button key={r.id} className="btn sm" onClick={() => onRecent(r)} title={`NPI ${r.npi || "not added"}`}>{shortName(r.name)}</button>)}</div>
        </div>
      )}
      <input aria-label="Search by name or NPI" placeholder="Search by name or NPI" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      <button className="btn link small" style={{ marginTop: 4 }} onClick={() => setMore(!more)} aria-expanded={more}>{more ? "Fewer filters" : "More filters"}</button>
      {more && (
        <div className="row wrapx" style={{ marginTop: 4 }}>
          <input aria-label="State" placeholder="State (MD)" maxLength={2} style={{ width: 80 }} value={f.state} onChange={(e) => setF({ ...f, state: e.target.value.toUpperCase() })} />
          <input aria-label="Specialty" placeholder="Specialty" style={{ flex: 1, minWidth: 110 }} value={f.specialty} onChange={(e) => setF({ ...f, specialty: e.target.value })} />
          <input aria-label="Practice group" placeholder="Practice group" style={{ flex: 1, minWidth: 110 }} value={f.group} onChange={(e) => setF({ ...f, group: e.target.value })} />
          <select aria-label="Enrollment status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            {STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
      )}
      {err && <p className="err small" role="alert">{err}</p>}
      <div className="pick" role="listbox" aria-label="Providers">
        {rows === null ? <div className="small muted" style={{ padding: 8 }}>Loading…</div>
          : rows.length ? rows.map((p) => (
            <button key={p.id} role="option" aria-selected={false} onClick={() => onPick(p)}>
              <b>{p.name}</b><div className="small muted">NPI {p.npi || "Not added"} · {p.state || "No state"} · {p.specialty || "No specialty"} · {p.open} open</div>
            </button>
          )) : <div className="small muted" style={{ padding: 8 }}>{restricted ? "No assigned providers match. Ask a manager to assign providers to you." : "No providers match."}</div>}
      </div>
    </section>
  );
}

function shortName(n: string): string {
  return n.length > 26 ? n.slice(0, 25) + "…" : n;
}
