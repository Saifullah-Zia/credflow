"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { useApp } from "@/lib/app-context";
import { ExpChip, fmtDate } from "@/lib/ui";

const KINDS = ["State license", "CDS registration", "DEA registration", "Board certification"];
const NO_STATE = ["DEA registration", "Board certification"];
const STATUS = ["active", "pending", "expired", "inactive"];
const LOC_KINDS: [string, string][] = [["practice", "Practice location"], ["mailing", "Mailing address"], ["billing", "Billing address"]];

const blankLic = { kind: "State license", state: "", number: "", issued_on: "", expires_on: "", status: "active", issuer: "", specialty: "" };
const blankLoc = { name: "", kind: "practice", address: "", state: "", phone: "", fax: "", accepting_new: true };

/** Licenses and registrations, plus practice locations, for one provider. */
export function LicensesTab({ p, reload }: { p: any; reload: () => void }) {
  const { toast } = useApp();
  const [lic, setLic] = useState<any>(null); // form: new (id undefined) or editing
  const [loc, setLoc] = useState<any>(null);
  const [verifying, setVerifying] = useState<number | null>(null);
  const [note, setNote] = useState("");

  async function call(fn: () => Promise<any>, msg: string) {
    try { await fn(); toast(msg); reload(); return true; } catch (e: any) { toast(e.message, true); return false; }
  }
  const saveLic = () => call(() => lic.id ? api(`/licenses/${lic.id}`, { method: "PATCH", body: lic }) : api(`/providers/${p.id}/licenses`, { body: lic }), "License saved").then((ok) => ok && setLic(null));
  const saveLoc = () => call(() => loc.id ? api(`/locations/${loc.id}`, { method: "PATCH", body: loc }) : api(`/providers/${p.id}/locations`, { body: loc }), "Location saved").then((ok) => ok && setLoc(null));

  return (
    <>
      <div className="head"><h3>Licenses and registrations</h3>
        <button className="btn sm" onClick={() => setLic({ ...blankLic, state: p.state || "" })}>Add license</button></div>
      <p className="small muted pad" style={{ margin: 0, paddingBottom: 0 }}>Uploading a license, CDS or DEA document adds it here. A person marks each one verified after checking it at the source. Applications use the license for the state being enrolled.</p>
      {lic && (
        <div className="pad grid g4" style={{ alignItems: "end" }}>
          <div className="field"><label htmlFor="lk">Type</label><select id="lk" value={lic.kind} onChange={(e) => setLic({ ...lic, kind: e.target.value })}>{KINDS.map((k) => <option key={k}>{k}</option>)}</select></div>
          <div className="field"><label htmlFor="ls">State</label><input id="ls" maxLength={2} value={lic.state} disabled={NO_STATE.includes(lic.kind)} onChange={(e) => setLic({ ...lic, state: e.target.value.toUpperCase() })} placeholder="MD" /></div>
          <div className="field"><label htmlFor="ln">{lic.kind === "Board certification" ? "Certificate number (if any)" : "Number"}</label><input id="ln" value={lic.number} onChange={(e) => setLic({ ...lic, number: e.target.value })} /></div>
          {lic.kind === "Board certification" && <>
            <div className="field"><label htmlFor="lb">Certifying board</label><input id="lb" value={lic.issuer || ""} onChange={(e) => setLic({ ...lic, issuer: e.target.value })} placeholder="American Board of Family Medicine" /></div>
            <div className="field"><label htmlFor="lsp">Board specialty</label><input id="lsp" value={lic.specialty || ""} onChange={(e) => setLic({ ...lic, specialty: e.target.value })} /></div>
          </>}
          <div className="field"><label htmlFor="lst">Status</label><select id="lst" value={lic.status} onChange={(e) => setLic({ ...lic, status: e.target.value })}>{STATUS.map((k) => <option key={k} value={k}>{k[0].toUpperCase() + k.slice(1)}</option>)}</select></div>
          <div className="field"><label htmlFor="li">Issued</label><input id="li" type="date" value={lic.issued_on || ""} onChange={(e) => setLic({ ...lic, issued_on: e.target.value })} /></div>
          <div className="field"><label htmlFor="le2">Expires</label><input id="le2" type="date" value={lic.expires_on || ""} onChange={(e) => setLic({ ...lic, expires_on: e.target.value })} /></div>
          <div className="btns"><button className="btn primary" disabled={lic.kind === "Board certification" ? !(lic.issuer || "").trim() : !lic.number.trim()} onClick={saveLic}>Save</button><button className="btn" onClick={() => setLic(null)}>Cancel</button></div>
          {lic.id && lic.verified_at && <p className="small muted" style={{ gridColumn: "1 / -1", margin: 0 }}>Changing the type, state, number or expiry removes the verified mark until someone checks it again.</p>}
        </div>
      )}
      <div className="scroll">
        <table>
          <thead><tr><th>Type</th><th>State</th><th>Number</th><th>Expires</th><th>Checked at source</th><th></th></tr></thead>
          <tbody>
            {p.licenses.map((x: any) => (
              <tr key={x.id}>
                <td><b>{x.kind}</b>{x.is_primary && x.kind === "State license" && <> <span className="chip teal">Primary</span></>}
                  {x.status !== "active" && <> <span className="chip gray">{x.status}</span></>}
                  {x.issuer && <div className="small">{x.issuer}{x.specialty ? " · " + x.specialty : ""}</div>}
                  <div className="small muted">{x.source === "document" ? "From an uploaded document" : "Added by hand"}</div></td>
                <td>{x.state || (NO_STATE.includes(x.kind) ? <span className="muted">National</span> : <span className="muted">Not added</span>)}</td>
                <td>{x.number || <span className="muted">Not added</span>}</td>
                <td>{fmtDate(x.expires_on)} <ExpChip days={x.days_left} /></td>
                <td>{x.verified_at ? <><span className="chip green">Verified</span><div className="small muted">{x.verified_by}, {fmtDate(x.verified_at)}: {x.verify_note}</div></>
                  : verifying === x.id ? (
                    <div className="field" style={{ minWidth: 240 }}>
                      <input autoFocus placeholder="Where you checked, e.g. MD Board of Physicians website" value={note} onChange={(e) => setNote(e.target.value)} />
                      <div className="btns"><button className="btn sm primary" disabled={!note.trim()} onClick={() => call(() => api(`/licenses/${x.id}/verify`, { body: { note } }), "Marked verified").then((ok) => { if (ok) { setVerifying(null); setNote(""); } })}>Save</button>
                        <button className="btn sm" onClick={() => setVerifying(null)}>Cancel</button></div>
                    </div>
                  ) : <button className="btn sm" onClick={() => { setVerifying(x.id); setNote(""); }}>I checked it</button>}</td>
                <td><div className="btns">
                  {!x.is_primary && x.kind === "State license" && <button className="btn sm" onClick={() => call(() => api(`/licenses/${x.id}`, { method: "PATCH", body: { is_primary: true } }), "Primary license changed")}>Make primary</button>}
                  <button className="btn sm" onClick={() => setLic({ ...x, number: x.number || "", issuer: x.issuer || "", specialty: x.specialty || "", issued_on: x.issued_on || "", expires_on: x.expires_on || "" })}>Edit</button>
                  <button className="btn sm danger" onClick={() => confirm(`Remove ${x.kind} ${x.state} ${x.number}?`) && call(() => api(`/licenses/${x.id}`, { method: "DELETE" }), "Removed")}>Remove</button>
                </div></td>
              </tr>
            ))}
            {!p.licenses.length && <tr><td colSpan={6} className="empty">No licenses yet. Upload the license document or click Add license.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="head" style={{ borderTop: "1px solid var(--line)" }}><h3>Practice locations</h3>
        <button className="btn sm" onClick={() => setLoc({ ...blankLoc, state: p.state || "" })}>Add location</button></div>
      <p className="small muted pad" style={{ margin: 0, paddingBottom: 0 }}>The primary practice location is the address applications use.</p>
      {loc && (
        <div className="pad grid g3" style={{ alignItems: "end" }}>
          <div className="field"><label htmlFor="cn1">Name</label><input id="cn1" value={loc.name} onChange={(e) => setLoc({ ...loc, name: e.target.value })} placeholder="Rockville office" /></div>
          <div className="field"><label htmlFor="ck">Type</label><select id="ck" value={loc.kind} onChange={(e) => setLoc({ ...loc, kind: e.target.value })}>{LOC_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
          <div className="field"><label htmlFor="cp">Phone</label><input id="cp" value={loc.phone} onChange={(e) => setLoc({ ...loc, phone: e.target.value })} /></div>
          <div className="field"><label htmlFor="cf">Fax</label><input id="cf" value={loc.fax || ""} onChange={(e) => setLoc({ ...loc, fax: e.target.value })} /></div>
          <div className="field" style={{ gridColumn: "span 2" }}><label htmlFor="ca1">Address</label><input id="ca1" value={loc.address} onChange={(e) => setLoc({ ...loc, address: e.target.value })} placeholder="Street, suite, city, state ZIP" /></div>
          <div className="field"><label htmlFor="cs1">State</label><input id="cs1" maxLength={2} value={loc.state} onChange={(e) => setLoc({ ...loc, state: e.target.value.toUpperCase() })} /></div>
          <label className="small" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={loc.accepting_new} onChange={(e) => setLoc({ ...loc, accepting_new: e.target.checked })} /> Accepting new patients</label>
          <div className="btns"><button className="btn primary" disabled={!loc.address.trim()} onClick={saveLoc}>Save</button><button className="btn" onClick={() => setLoc(null)}>Cancel</button></div>
        </div>
      )}
      <div className="list">
        {p.locations.map((x: any) => (
          <div className="item" key={x.id}>
            <div className="grow"><b>{x.name || LOC_KINDS.find(([k]) => k === x.kind)?.[1]}</b> {x.is_primary && <span className="chip teal">Primary</span>} {x.kind !== "practice" && <span className="chip gray">{x.kind}</span>}
              <div className="small">{x.address}{x.phone ? " · " + x.phone : ""}{x.fax ? " · Fax " + x.fax : ""}{!x.accepting_new ? " · Not accepting new patients" : ""}</div></div>
            {!x.is_primary && <button className="btn sm" onClick={() => call(() => api(`/locations/${x.id}`, { method: "PATCH", body: { is_primary: true } }), "Primary location changed")}>Make primary</button>}
            <button className="btn sm" onClick={() => setLoc({ ...x })}>Edit</button>
            <button className="btn sm danger" onClick={() => confirm(`Remove ${x.name || x.address}?`) && call(() => api(`/locations/${x.id}`, { method: "DELETE" }), "Removed")}>Remove</button>
          </div>
        ))}
        {!p.locations.length && <div className="empty">No locations yet.</div>}
      </div>
    </>
  );
}

const EDU_KINDS = ["Medical school", "Undergraduate", "Internship", "Residency", "Fellowship", "Other training"];
const CONTACT_KINDS: [string, string][] = [["reference", "Professional reference"], ["practice", "Practice contact"], ["credentialing", "Credentialing contact"]];
const blankEdu = { kind: "Medical school", institution: "", program: "", city: "", state: "", start: "", end: "", completed: true };
const blankContact = { kind: "reference", name: "", title: "", organization: "", phone: "", fax: "", email: "", address: "" };
const na = (v: any) => v || <span className="muted">Not added</span>;

/** Education and training, plus references and contacts. Applications and the Chrome extension read these. */
export function EducationTab({ p, reload }: { p: any; reload: () => void }) {
  const { toast } = useApp();
  const [edu, setEdu] = useState<any>(null);
  const [con, setCon] = useState<any>(null);
  async function call(fn: () => Promise<any>, msg: string) {
    try { await fn(); toast(msg); reload(); return true; } catch (e: any) { toast(e.message, true); return false; }
  }
  const saveEdu = () => call(() => edu.id ? api(`/education/${edu.id}`, { method: "PATCH", body: edu }) : api(`/providers/${p.id}/education`, { body: edu }), "Saved").then((ok) => ok && setEdu(null));
  const saveCon = () => call(() => con.id ? api(`/contacts/${con.id}`, { method: "PATCH", body: con }) : api(`/providers/${p.id}/contacts`, { body: con }), "Saved").then((ok) => ok && setCon(null));
  const education: any[] = p.education || [];
  const contacts: any[] = p.contacts || [];
  const refs = contacts.filter((c) => c.kind === "reference").length;
  const missing = [
    !education.some((e) => e.kind === "Medical school") && "medical school",
    !education.some((e) => e.kind === "Residency") && "residency",
    refs < 2 && `${2 - refs} more professional reference${refs === 1 ? "" : "s"}`,
    !contacts.some((c) => c.kind === "credentialing") && "a credentialing contact",
  ].filter(Boolean) as string[];
  const ed = (k: string, l: string, type = "text", span = 1) => (
    <div className="field" style={span > 1 ? { gridColumn: `span ${span}` } : undefined}><label htmlFor={"ed_" + k}>{l}</label>
      <input id={"ed_" + k} type={type} maxLength={k === "state" ? 2 : undefined} value={edu[k] || ""} onChange={(e) => setEdu({ ...edu, [k]: k === "state" ? e.target.value.toUpperCase() : e.target.value })} /></div>
  );
  const cf = (k: string, l: string, type = "text", span = 1) => (
    <div className="field" style={span > 1 ? { gridColumn: `span ${span}` } : undefined}><label htmlFor={"co_" + k}>{l}</label>
      <input id={"co_" + k} type={type} value={con[k] || ""} onChange={(e) => setCon({ ...con, [k]: e.target.value })} /></div>
  );
  return (
    <>
      {missing.length > 0 && <div className="pad small"><span className="chip amber">Missing</span> Not added yet: {missing.join(", ")}. CredFlow leaves these empty on applications until someone adds them.</div>}
      <div className="head"><h3>Education and training</h3><button className="btn sm" onClick={() => setEdu({ ...blankEdu })}>Add education</button></div>
      {edu && (
        <div className="pad grid g4" style={{ alignItems: "end" }}>
          <div className="field"><label htmlFor="ed_kind">Type</label><select id="ed_kind" value={edu.kind} onChange={(e) => setEdu({ ...edu, kind: e.target.value })}>{EDU_KINDS.map((k) => <option key={k}>{k}</option>)}</select></div>
          {ed("institution", "School or hospital", "text", 2)}
          {ed("program", "Program or degree")}
          {ed("city", "City")}{ed("state", "State")}
          {ed("start", "Start", "date")}{ed("end", "End", "date")}
          <label className="small" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={!!edu.completed} onChange={(e) => setEdu({ ...edu, completed: e.target.checked })} /> Completed</label>
          <div className="btns"><button className="btn primary" disabled={!edu.institution.trim()} onClick={saveEdu}>Save</button><button className="btn" onClick={() => setEdu(null)}>Cancel</button></div>
        </div>
      )}
      <div className="scroll">
        <table>
          <thead><tr><th>Type</th><th>School or hospital</th><th>Program</th><th>Dates</th><th></th></tr></thead>
          <tbody>
            {education.map((x) => (
              <tr key={x.id}>
                <td><b>{x.kind}</b>{!x.completed && <> <span className="chip gray">Not completed</span></>}</td>
                <td>{x.institution}<div className="small muted">{[x.city, x.state].filter(Boolean).join(", ")}</div></td>
                <td>{na(x.program)}</td>
                <td className="small">{x.start ? fmtDate(x.start) : "Start not added"} to {x.end ? fmtDate(x.end) : "end not added"}</td>
                <td><div className="btns">
                  <button className="btn sm" onClick={() => setEdu({ ...x, program: x.program || "", city: x.city || "", state: x.state || "", start: x.start || "", end: x.end || "" })}>Edit</button>
                  <button className="btn sm danger" onClick={() => confirm(`Remove ${x.kind} at ${x.institution}?`) && call(() => api(`/education/${x.id}`, { method: "DELETE" }), "Removed")}>Remove</button>
                </div></td>
              </tr>
            ))}
            {!education.length && <tr><td colSpan={5} className="empty">No education added yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="head" style={{ borderTop: "1px solid var(--line)" }}><h3>References and contacts</h3><button className="btn sm" onClick={() => setCon({ ...blankContact })}>Add contact</button></div>
      <p className="small muted pad" style={{ margin: 0, paddingBottom: 0 }}>Most payers ask for two or three professional references, plus the office and credentialing contacts they should call.</p>
      {con && (
        <div className="pad grid g4" style={{ alignItems: "end" }}>
          <div className="field"><label htmlFor="co_kind">Type</label><select id="co_kind" value={con.kind} onChange={(e) => setCon({ ...con, kind: e.target.value })}>{CONTACT_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
          {cf("name", "Name")}{cf("title", "Title")}{cf("organization", "Organization")}
          {cf("phone", "Phone")}{cf("fax", "Fax")}{cf("email", "Email", "email", 2)}
          {cf("address", "Address", "text", 3)}
          <div className="btns"><button className="btn primary" disabled={!con.name.trim()} onClick={saveCon}>Save</button><button className="btn" onClick={() => setCon(null)}>Cancel</button></div>
        </div>
      )}
      <div className="list">
        {contacts.map((x) => (
          <div className="item" key={x.id}>
            <div className="grow"><b>{x.name}</b> <span className="chip gray">{CONTACT_KINDS.find(([k]) => k === x.kind)?.[1] || x.kind}</span>
              <div className="small">{[x.title, x.organization].filter(Boolean).join(", ") || <span className="muted">Title and organization not added</span>}</div>
              <div className="small muted">{[x.phone && "Phone " + x.phone, x.fax && "Fax " + x.fax, x.email, x.address].filter(Boolean).join(" · ") || "No phone or email added"}</div></div>
            <button className="btn sm" onClick={() => setCon({ ...blankContact, ...Object.fromEntries(Object.entries(x).map(([k, v]) => [k, v ?? ""])) })}>Edit</button>
            <button className="btn sm danger" onClick={() => confirm(`Remove ${x.name}?`) && call(() => api(`/contacts/${x.id}`, { method: "DELETE" }), "Removed")}>Remove</button>
          </div>
        ))}
        {!contacts.length && <div className="empty">No references or contacts yet.</div>}
      </div>
    </>
  );
}
