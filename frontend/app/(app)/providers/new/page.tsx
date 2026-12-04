"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { NpiChecks } from "@/components/npicheck";
import { Doc, DocUpload } from "@/components/docs";
import { api, useApi } from "@/lib/api";
import { useApp, useCrumbs } from "@/lib/app-context";
import { PayerPicker, suggestedPayers } from "@/components/payerpicker";
import { Stepper } from "@/lib/ui";

const STEPS = ["Basic info", "Upload documents", "Check AI results", "Choose payers"];

export default function NewProvider() {
  const router = useRouter();
  const { meta, toast } = useApp();
  useCrumbs(<><Link href="/providers">Providers</Link> / Add provider</>, "new");
  const [step, setStep] = useState(0);
  const [pid, setPid] = useState<number | null>(null);
  const [info, setInfo] = useState({ name: "", specialty: "", npi: "", state: "", email: "", phone: "", practice_address: "" });
  const [groupId, setGroupId] = useState(0);
  const { data: groups } = useApi<any[]>("/groups");
  const [npiNote, setNpiNote] = useState<{ tone: string; text: string } | null>(null);
  const [check, setCheck] = useState<any>(null);
  const [nppesAddr, setNppesAddr] = useState("");
  const [docs, setDocs] = useState<Doc[]>([]);
  const [edits, setEdits] = useState<Record<number, { doc_type: string; number: string; expires_on: string }>>({});
  const [profile, setProfile] = useState({ dob: "", specialty: "" });
  const [payers, setPayers] = useState<number[] | null>(null);
  const chosen = payers ?? suggestedPayers(meta.payer_info, info.state, !!groupId);
  const [prefill, setPrefill] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function saveInfo() {
    setError("");
    if (!info.name.trim()) return setError("Enter the provider's full legal name.");
    if (info.npi && !/^\d{10}$/.test(info.npi.trim())) return setError("NPI must be 10 digits.");
    setBusy(true);
    try {
      const body = { ...info, group_id: groupId };
      const id = pid || (await api("/providers", { body })).id;
      if (pid) await api(`/providers/${pid}`, { method: "PATCH", body });
      setPid(id);
      if (/^\d{10}$/.test(info.npi.trim())) {
        const r = await api(`/providers/${id}/verify-npi`, { method: "POST" }).catch(() => null);
        if (r?.check && r.result !== "ok") { setCheck(r.check); setBusy(false); return setError("NPPES shows differences: review them below, fix what's wrong, or click Continue anyway."); }
      }
      setStep(1);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }

  function toReview() {
    const ed: typeof edits = {};
    docs.forEach((d) => (ed[d.id] = { doc_type: d.doc_type, number: d.number, expires_on: d.expires_on || "" }));
    setEdits(ed);
    const pick = (f: string) => docs.map((d) => d.extracted?.[f]).find((v) => v);
    setProfile({ dob: pick("date_of_birth") || "", specialty: info.specialty || pick("specialty") || "" });
    setStep(2);
  }

  async function saveReview() {
    setBusy(true);
    try {
      for (const d of docs) {
        const e = edits[d.id];
        if (e && (e.doc_type !== d.doc_type || e.number !== d.number || e.expires_on !== (d.expires_on || "")))
          await api(`/documents/${d.id}`, { method: "PATCH", body: e });
      }
      const body: Record<string, string> = {};
      if (profile.dob) body.dob = profile.dob;
      if (profile.specialty) body.specialty = profile.specialty;
      const caqh = docs.find((d) => (edits[d.id]?.doc_type || d.doc_type) === "CAQH attestation");
      if (caqh && edits[caqh.id]?.expires_on) body.caqh_attest_due = edits[caqh.id].expires_on;
      if (Object.keys(body).length) await api(`/providers/${pid}`, { method: "PATCH", body });
      setStep(3);
    } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  }

  async function finish() {
    setBusy(true);
    try {
      const r = await api(`/providers/${pid}/enrollments/init`, { body: { payers: chosen, prefill } });
      toast("Provider created" + (r.prefilled ? `. Application data ready for ${r.prefilled} payers` : ""));
      router.push(`/providers/${pid}?tab=enrollments`);
    } catch (e: any) { toast(e.message, true); setBusy(false); }
  }

  async function cancel() {
    if (pid && confirm("Discard this new provider and any uploaded documents?")) {
      await api(`/providers/${pid}?discard=true`, { method: "DELETE" }).catch(() => {});
      router.push("/providers");
    } else if (!pid) router.push("/providers");
  }

  async function lookupNpi() {
    const n = info.npi.trim();
    if (!/^\d{10}$/.test(n)) return setNpiNote({ tone: "red", text: "Enter the 10-digit NPI first." });
    setNpiNote({ tone: "gray", text: "Looking up NPPES…" });
    try {
      const r = await api(`/nppes/${n}`);
      if (!r.found) return setNpiNote({ tone: "red", text: r.message });
      if (r.type === "organization")
        return setNpiNote({ tone: "red", text: `This is a GROUP NPI (${r.name}). Enter the provider's own individual NPI here; add the group under Groups & practices.` });
      setInfo({ ...info, name: info.name || [r.name, r.credential].filter(Boolean).join(", "), specialty: info.specialty || `${r.taxonomy_code} ${r.taxonomy}`.trim(),
        state: info.state || r.license_state || r.location.state,
        practice_address: info.practice_address || (groupId ? "" : r.location.text) });
      setNppesAddr(r.location.text);
      setNpiNote({ tone: "green", text: `NPPES: ${r.name}${r.credential ? ", " + r.credential : ""} · ${r.status} · ${r.taxonomy}${r.taxonomies?.length > 1 ? ` (+${r.taxonomies.length - 1} more taxonomies: ${r.taxonomies.slice(1).map((t: any) => t.code).join(", ")})` : ""} · license ${r.license_state} ${r.license || "Not added"} · practice location ${r.location.text}` });
    } catch (e: any) { setNpiNote({ tone: "red", text: e.message }); }
  }

  const set = (k: keyof typeof info) => (e: React.ChangeEvent<HTMLInputElement>) => setInfo({ ...info, [k]: e.target.value });
  let body: React.ReactNode;

  if (step === 0) {
    body = (
      <>
        <div className="pad grid g3">
          <div className="field"><label htmlFor="wn">Full legal name *</label><input id="wn" value={info.name} onChange={set("name")} placeholder="Dr. Omar Siddiqui" autoFocus /></div>
          <div className="field"><label htmlFor="ws">Specialty</label><input id="ws" value={info.specialty} onChange={set("specialty")} placeholder="Neurology" /></div>
          <div className="field"><label htmlFor="wnpi">Provider NPI (individual, 10 digits)</label>
            <div className="btns"><input id="wnpi" value={info.npi} onChange={(e) => { set("npi")(e); setNpiNote(null); setCheck(null); }} placeholder="1029384756" inputMode="numeric" style={{ flex: 1 }} />
              <button className="btn" type="button" onClick={lookupNpi}>Look up</button></div>
          </div>
          <div className="field"><label htmlFor="wst">Practice state</label><input id="wst" value={info.state} onChange={set("state")} placeholder="TX" maxLength={2} /></div>
          <div className="field"><label htmlFor="we">Provider email</label><input id="we" type="email" value={info.email} onChange={set("email")} placeholder="name@practice.com" /></div>
          <div className="field"><label htmlFor="wp">Phone</label><input id="wp" value={info.phone} onChange={set("phone")} /></div>
          <div className="field"><label htmlFor="wg">Group / practice (bills under)</label>
            <select id="wg" value={groupId} onChange={(e) => {
              const g = +e.target.value; setGroupId(g); setCheck(null);
              if (!g && !info.practice_address && nppesAddr) setInfo({ ...info, practice_address: nppesAddr });
            }}>
              <option value={0}>No group: solo provider</option>
              {groups?.map((g) => <option key={g.id} value={g.id}>{g.name}{g.npi ? " · NPI " + g.npi : ""}</option>)}
            </select>
            <span className="small muted">Group missing? <Link href="/groups" target="_blank">Add it under Groups &amp; practices</Link>, then reload.</span>
          </div>
          <div className="field" style={{ gridColumn: "span 2" }}><label htmlFor="wa">{groupId ? "Practice address (leave empty to use the group's)" : "Practice address"}</label><input id="wa" value={info.practice_address} onChange={set("practice_address")} placeholder={groups?.find((g) => g.id === groupId)?.address || "Street, city, state ZIP"} /></div>
        </div>
        {npiNote && <div className="pad" style={{ paddingTop: 0 }}><span className={"chip " + npiNote.tone} style={{ whiteSpace: "normal", lineHeight: 1.5 }}>{npiNote.text}</span></div>}
        {check && <div className="pad" style={{ paddingTop: 0 }}><NpiChecks check={check} /></div>}
        {error && <div className="pad error" style={{ paddingTop: 0 }}>{error}</div>}
        <div className="pad btns" style={{ borderTop: "1px solid var(--line)" }}>
          <button className="btn" onClick={cancel}>Cancel</button>
          {check && <button className="btn" onClick={() => { setError(""); setStep(1); }}>Continue anyway</button>}
          <button className="btn primary" disabled={busy} onClick={saveInfo}>{busy ? "Checking NPPES…" : check ? "Save changes & check again" : "Next: upload documents"}</button>
        </div>
      </>
    );
  } else if (step === 1) {
    body = (
      <>
        <div className="pad"><DocUpload providerId={pid!} onUploaded={(d) => setDocs((x) => [...x, d])} /></div>
        <div className="pad btns" style={{ borderTop: "1px solid var(--line)" }}>
          <button className="btn" onClick={() => setStep(0)}>Back</button>
          <button className="btn" onClick={() => setStep(3)}>Skip: add documents later</button>
          <button className="btn primary" disabled={!docs.length} onClick={toReview}>Next: check AI results ({docs.length})</button>
        </div>
      </>
    );
  } else if (step === 2) {
    body = (
      <>
        <div className="pad">
          <p className="sub" style={{ margin: "0 0 14px" }}>
            {meta.ai_live ? `AI read ${docs.length} documents. Check each value against the document; uncertain values are marked.` : "Demo AI mode: enter each document's number and expiry date by hand."}
          </p>
          <div className="scroll">
            <table>
              <thead><tr><th>File</th><th>Type</th><th>Number</th><th>Expires</th></tr></thead>
              <tbody>
                {docs.map((d) => {
                  const e = edits[d.id];
                  const low: string[] = d.extracted?.uncertain_fields || [];
                  const upd = (k: string, v: string) => setEdits({ ...edits, [d.id]: { ...e, [k]: v } });
                  return (
                    <tr key={d.id}>
                      <td><a href={`/api/documents/${d.id}/file`} target="_blank" rel="noreferrer">{d.filename}</a>{d.extracted?.notes && <div className="small muted">{d.extracted.notes}</div>}</td>
                      <td><div className="field"><select value={e.doc_type} onChange={(x) => upd("doc_type", x.target.value)}>{meta.doc_types.map((t) => <option key={t}>{t}</option>)}</select></div></td>
                      <td><div className="field"><input value={e.number} onChange={(x) => upd("number", x.target.value)} style={low.includes("document_number") ? { borderColor: "#D97706" } : undefined} /></div></td>
                      <td><div className="field"><input type="date" value={e.expires_on} onChange={(x) => upd("expires_on", x.target.value)} style={low.includes("expiry_date") ? { borderColor: "#D97706" } : undefined} /></div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="grid g3" style={{ marginTop: 16 }}>
            <div className="field"><label htmlFor="rs">Specialty</label><input id="rs" value={profile.specialty} onChange={(e) => setProfile({ ...profile, specialty: e.target.value })} /></div>
            <div className="field"><label htmlFor="rd">Date of birth (stored encrypted)</label><input id="rd" value={profile.dob} onChange={(e) => setProfile({ ...profile, dob: e.target.value })} placeholder="MM/DD/YYYY" /></div>
          </div>
        </div>
        <div className="pad btns" style={{ borderTop: "1px solid var(--line)" }}>
          <button className="btn" onClick={() => setStep(1)}>Back</button>
          <button className="btn primary" disabled={busy} onClick={saveReview}>Looks right: next</button>
        </div>
      </>
    );
  } else {
    body = (
      <>
        <div className="pad">
          <p className="sub" style={{ margin: "0 0 14px" }}>Select the insurance payers to enroll this provider with. Suggestions are based on the practice state and whether the provider bills under a group: you can change them any time on the provider's Enrollments tab.</p>
          <PayerPicker value={chosen} onChange={setPayers} state={info.state} hasGroup={!!groupId} />
          <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 16 }}>
            <input type="checkbox" checked={prefill} onChange={(e) => setPrefill(e.target.checked)} style={{ width: 18, height: 18, accentColor: "#0F766E" }} /> Prepare application data for the selected payers now
          </label>
        </div>
        <div className="pad btns" style={{ borderTop: "1px solid var(--line)" }}>
          <button className="btn" onClick={() => setStep(docs.length ? 2 : 1)}>Back</button>
          <button className="btn primary" disabled={busy || !chosen.length} onClick={finish}>Create provider</button>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="pagehead"><div><h1>Add provider</h1><p className="sub">Upload once: AI builds the master profile and fills every payer application from it.</p></div></div>
      <section className="card"><Stepper steps={STEPS} pos={step} /><div style={{ borderTop: "1px solid var(--line)" }}>{body}</div></section>
    </>
  );
}
