"use client";
import { useEffect, useState } from "react";
import { api, useApi } from "@/lib/api";
import { useApp } from "@/lib/app-context";
import { fmtDate, fmtDateTime } from "@/lib/ui";

const AUTOMATION: Record<string, [string, string]> = {
  not_reviewed: ["Terms not reviewed", "gray"], allowed: ["Autofill allowed", "green"], restricted: ["Restricted", "amber"], prohibited: ["Not allowed", "red"],
};
const TEST: Record<string, [string, string]> = { untested: ["Not tested", "gray"], passing: ["Passing", "green"], failing: ["Failing", "red"] };
const MAP_STATUS: Record<string, [string, string]> = {
  proposed: ["Waiting for approval", "amber"], approved: ["Approved", "green"], disabled: ["Turned off", "gray"], needs_review: ["Label changed: check", "red"],
};
const blank = { name: "", domain: "", adapter: "generic", adapter_version: "1", automation: "not_reviewed", test_status: "untested", last_tested_on: "", notes: "", enabled: false, supported_fields: [] as string[] };

/** Portals the Chrome extension may fill, and the field mappings employees proposed. */
export default function Portals() {
  const { user, toast } = useApp();
  const canEdit = user.role === "admin" || user.role === "manager";
  const { data, reload } = useApi<any>("/portals");
  const [mapFilter, setMapFilter] = useState("to_review");
  const { data: maps, reload: reloadMaps } = useApi<any[]>("/field-mappings");
  const [form, setForm] = useState<any>(null);

  // Opened from the Chrome extension's "Add this site" link: start a new portal with that address.
  useEffect(() => {
    const add = new URLSearchParams(window.location.search).get("add");
    if (!add || !canEdit) return;
    const host = add.trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0];
    if (!/^[a-z0-9.-]+(:\d+)?$/.test(host)) return;
    setForm({ ...blank, name: host, domain: host });
    history.replaceState(null, "", "/portals");
  }, [canEdit]);

  async function savePortal() {
    const body = { ...form, last_tested_on: form.last_tested_on || null };
    try {
      if (form.id) await api(`/portals/${form.id}`, { method: "PATCH", body }); else await api("/portals", { body });
      setForm(null); reload(); toast("Portal saved");
    } catch (e: any) { toast(e.message, true); }
  }
  async function toggle(x: any) {
    try { await api(`/portals/${x.id}`, { method: "PATCH", body: { enabled: !x.enabled } }); reload(); toast(x.enabled ? "Autofill turned off for " + x.name : "Autofill turned on for " + x.name); }
    catch (e: any) { toast(e.message, true); }
  }
  async function setMap(m: any, status: string) {
    try { await api(`/field-mappings/${m.id}`, { method: "PATCH", body: { status } }); reloadMaps(); reload(); toast(status === "approved" ? "Mapping approved" : "Mapping turned off"); }
    catch (e: any) { toast(e.message, true); }
  }
  const shownMaps = (maps || []).filter((m) => mapFilter === "all" || (mapFilter === "to_review" ? ["proposed", "needs_review"].includes(m.status) : m.status === mapFilter));
  const fields: { key: string; label: string }[] = data?.fields || [];

  return (
    <>
      <div className="pagehead"><div><h1>Portals & autofill</h1>
        <p className="sub">Which payer websites the CredFlow Chrome extension may fill. A real portal stays off until someone has read its terms of use, set its exact web address and recorded a passing test. The extension never submits, signs or attaches anything.</p></div>
        {canEdit && <button className="btn primary" onClick={() => setForm({ ...blank })}>+ Add portal</button>}</div>

      {form && (
        <section className="card" style={{ marginBottom: 18 }}>
          <div className="head"><h3>{form.id ? "Edit " + form.name : "Add a portal"}</h3></div>
          <div className="pad grid g3" style={{ alignItems: "end" }}>
            <div className="field"><label htmlFor="pn">Name</label><input id="pn" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
            <div className="field"><label htmlFor="pd">Verified website host</label><input id="pd" value={form.domain} disabled={form.is_mock} placeholder="portal.example.com" onChange={(e) => setForm({ ...form, domain: e.target.value })} /></div>
            <div className="field"><label htmlFor="pa">Automation (after reading the terms)</label>
              <select id="pa" value={form.automation} onChange={(e) => setForm({ ...form, automation: e.target.value })}>{Object.entries(AUTOMATION).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></div>
            <div className="field"><label htmlFor="pad">Adapter</label><input id="pad" value={form.adapter} onChange={(e) => setForm({ ...form, adapter: e.target.value })} /></div>
            <div className="field"><label htmlFor="pv">Adapter version</label><input id="pv" value={form.adapter_version} onChange={(e) => setForm({ ...form, adapter_version: e.target.value })} /></div>
            <div className="field"><label htmlFor="pt">Test result</label>
              <select id="pt" value={form.test_status} onChange={(e) => setForm({ ...form, test_status: e.target.value })}>{Object.entries(TEST).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></div>
            <div className="field"><label htmlFor="ptd">Last tested on</label><input id="ptd" type="date" value={form.last_tested_on || ""} onChange={(e) => setForm({ ...form, last_tested_on: e.target.value })} /></div>
            <div className="field" style={{ gridColumn: "span 2" }}><label htmlFor="pno">Notes and restrictions</label><textarea id="pno" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
            <div className="field" style={{ gridColumn: "1 / -1" }}><label htmlFor="psf">Fields this portal asks for (optional, for reference)</label>
              <select id="psf" multiple size={6} value={form.supported_fields} onChange={(e) => setForm({ ...form, supported_fields: Array.from(e.target.selectedOptions).map((o) => o.value) })}>
                {fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</select></div>
            <label className="small" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={!!form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /> Autofill on</label>
            <div className="btns"><button className="btn primary" disabled={!form.name.trim()} onClick={savePortal}>Save</button><button className="btn" onClick={() => setForm(null)}>Cancel</button></div>
          </div>
        </section>
      )}

      <section className="card" style={{ marginBottom: 18 }}>
        <div className="scroll">
          <table>
            <thead><tr><th>Portal</th><th>Website</th><th>Terms</th><th>Test</th><th>Mappings</th><th>Autofill</th>{canEdit && <th></th>}</tr></thead>
            <tbody>
              {(data?.portals || []).map((x: any) => (
                <tr key={x.id}>
                  <td><b>{x.name}</b>{x.is_mock && <> <span className="chip teal">Test only</span></>}
                    <div className="small muted">Adapter {x.adapter}{x.adapter_version ? " v" + x.adapter_version : ""}{x.updated_by ? ` · changed by ${x.updated_by} ${fmtDateTime(x.updated_at)}` : ""}</div>
                    {x.notes && <div className="small">{x.notes}</div>}</td>
                  <td className="small">{x.domain || <span className="muted">Not added</span>}</td>
                  <td><span className={"chip " + (AUTOMATION[x.automation]?.[1] || "gray")}>{AUTOMATION[x.automation]?.[0] || x.automation}</span></td>
                  <td><span className={"chip " + (TEST[x.test_status]?.[1] || "gray")}>{TEST[x.test_status]?.[0] || x.test_status}</span>
                    <div className="small muted">{x.last_tested_on ? fmtDate(x.last_tested_on) : "No test date"}</div></td>
                  <td className="small">{x.mappings} approved{x.to_review ? <> · <b>{x.to_review} to review</b></> : ""}</td>
                  <td>{x.fill_allowed ? <span className="chip green">On</span> : <span className="chip gray">Off</span>}</td>
                  {canEdit && <td><div className="btns">
                    <button className="btn sm" onClick={() => setForm({ ...blank, ...x, last_tested_on: x.last_tested_on ? x.last_tested_on.slice(0, 10) : "" })}>Edit</button>
                    <button className="btn sm" onClick={() => toggle(x)}>{x.enabled ? "Turn off" : "Turn on"}</button>
                  </div></td>}
                </tr>
              ))}
              {data && !data.portals.length && <tr><td colSpan={7} className="empty">No portals yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card">
        <div className="head"><h3>Field mappings</h3>
          <div className="btns" role="tablist" aria-label="Filter mappings">
            {[["to_review", "To review"], ["approved", "Approved"], ["disabled", "Turned off"], ["all", "All"]].map(([k, l]) => (
              <button key={k} role="tab" aria-selected={mapFilter === k} className={"btn sm" + (mapFilter === k ? " primary" : "")} onClick={() => setMapFilter(k)}>{l}</button>))}
          </div></div>
        <p className="small muted pad" style={{ margin: 0, paddingBottom: 0 }}>When the extension cannot tell what a portal field asks for, an employee can link it to a profile field. A manager approves the link before the extension uses it for everyone. If the portal later changes the field&apos;s label, the link is set aside for review.</p>
        <div className="scroll">
          <table>
            <thead><tr><th>Portal</th><th>Portal field</th><th>CredFlow field</th><th>Status</th><th>Proposed by</th>{canEdit && <th></th>}</tr></thead>
            <tbody>
              {shownMaps.map((m) => (
                <tr key={m.id}>
                  <td className="small">{m.portal}<div className="muted">{m.page}</div></td>
                  <td><b>{m.field_label || <span className="muted">No label</span>}</b><div className="small muted">{m.field_id}</div></td>
                  <td>{m.profile_label}</td>
                  <td><span className={"chip " + (MAP_STATUS[m.status]?.[1] || "gray")}>{MAP_STATUS[m.status]?.[0] || m.status}</span>
                    {m.approved_by && <div className="small muted">{m.approved_by}, {fmtDate(m.approved_at)}</div>}</td>
                  <td className="small">{m.created_by}</td>
                  {canEdit && <td><div className="btns">
                    {m.status !== "approved" && <button className="btn sm primary" onClick={() => setMap(m, "approved")}>Approve</button>}
                    {m.status !== "disabled" && <button className="btn sm" onClick={() => setMap(m, "disabled")}>Turn off</button>}
                  </div></td>}
                </tr>
              ))}
              {maps && !shownMaps.length && <tr><td colSpan={6} className="empty">Nothing here.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
