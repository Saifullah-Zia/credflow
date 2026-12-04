"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { DocRow, DocUpload } from "@/components/docs";
import { NpiChecks } from "@/components/npicheck";
import { ChecklistTab, DisclosuresTab, WorkHistoryTab } from "@/components/credfile";
import { api, useApi } from "@/lib/api";
import { useApp, useCrumbs } from "@/lib/app-context";
import { useProviderEmail } from "@/components/email";
import { PayerPicker } from "@/components/payerpicker";
import { CaqhStatus } from "@/components/caqh";
import { EducationTab, LicensesTab } from "@/components/records";
import { ProviderLinks } from "@/components/links";
import { ErrorBox, ExpChip, fmtDate, fmtDateTime, Kv, Loading, StageChip, TypeChip } from "@/lib/ui";

const TABS: [string, string][] = [["profile", "Master profile"], ["checklist", "Checklist"], ["documents", "Documents"], ["licenses", "Licenses & locations"], ["education", "Education & contacts"], ["history", "Work history"], ["disclosures", "Disclosures"],
  ["caqh", "CAQH"], ["enrollments", "Enrollments"], ["activity", "Activity"]];
const EDIT_FIELDS: [string, string, string?][] = [
  ["name", "Full legal name"], ["suffix", "Professional suffix (MD, DO, NP)"], ["specialty", "Specialty"], ["npi", "Provider NPI (individual, 10 digits)"], ["state", "Practice state (2 letters)"],
  ["email", "Email", "email"], ["phone", "Phone"], ["fax", "Fax"], ["ssn", "SSN (leave blank to keep)"], ["dob", "Date of birth (leave blank to keep)"],
  ["caqh_id", "CAQH ID"], ["tin", "Tax ID (leave blank to use the group's)"], ["practice_address", "Practice address (blank: group's)"],
];

export default function ProviderPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { meta, toast } = useApp();
  const email = useProviderEmail();
  const { data: p, error, reload, setData: setP } = useApi<any>("/providers/" + id);
  const [tab, setTab] = useState("profile");
  const [revealed, setRevealed] = useState<{ ssn: string; dob: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [payerEdit, setPayerEdit] = useState<number[] | null>(null);
  const [npiResult, setNpiResult] = useState<any>(null);
  const { data: groups } = useApi<any[]>("/groups");
  const [attestDue, setAttestDue] = useState("");
  const [extraForm, setExtraForm] = useState<{ payer: number; state: string } | null>(null);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t && TABS.some(([k]) => k === t)) setTab(t);
  }, []);
  useEffect(() => { if (p) setAttestDue(p.caqh_attest_due || ""); }, [p]);
  useCrumbs(<><Link href="/providers">Providers</Link> / {p?.name || "…"}</>, p?.name || "");

  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!p) return <Loading />;

  async function run(key: string, fn: () => Promise<any>, ok?: string | ((r: any) => string)) {
    setBusy(key);
    try {
      const r = await fn();
      if (ok) toast(typeof ok === "function" ? ok(r) : ok);
      await reload();
      return r;
    } catch (e: any) { toast(e.message, true); } finally { setBusy(""); }
  }

  function startEdit() {
    const f: Record<string, string> = {};
    EDIT_FIELDS.forEach(([k]) => (f[k] = k === "ssn" || k === "dob" ? "" : p[k] || ""));
    f.group_id = String(p.group_id || 0);
    setForm(f);
    setEditing(true);
  }
  async function saveEdit() {
    const body: Record<string, string> = {};
    EDIT_FIELDS.forEach(([k]) => { if (!((k === "ssn" || k === "dob") && !form[k])) body[k] = form[k]; });
    const r = await run("save", () => api(`/providers/${id}`, { method: "PATCH", body: { ...body, group_id: +form.group_id || 0 } }), "Profile saved");
    if (r) { setEditing(false); setRevealed(null); }
  }
  async function reveal() {
    if (revealed) return setRevealed(null);
    try { setRevealed(await api(`/providers/${id}/reveal`, { method: "POST" })); } catch (e: any) { toast(e.message, true); }
  }
  async function archive() {
    if (!confirm(`Archive ${p.name}?\n\nThe provider leaves the lists, the board and the work queue. Pending follow-up drafts are discarded. Nothing is deleted: you can restore the provider from Providers, Archived.`)) return;
    try { await api(`/providers/${id}`, { method: "DELETE" }); toast("Provider archived"); router.push("/providers"); } catch (e: any) { toast(e.message, true); }
  }
  async function restore() {
    await run("restore", () => api(`/providers/${id}/restore`, { method: "POST" }), "Provider restored");
  }

  const doc = (t: string) => p.documents.find((d: any) => d.doc_type === t);
  const lic = doc("State medical license"), dea = doc("DEA certificate"), board = doc("Board certification"), coi = doc("Malpractice COI");
  const ds = (d: any) => (d ? d.filename : "Missing");
  let body: React.ReactNode = null;

  if (tab === "profile") {
    body = editing ? (
      <div className="pad">
        <div className="grid g3">
          {EDIT_FIELDS.map(([k, l, type]) => (
            <div className="field" key={k}><label htmlFor={"e_" + k}>{l}</label><input id={"e_" + k} type={type || "text"} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} /></div>
          ))}
          <div className="field"><label htmlFor="e_group">Group / practice (bills under)</label>
            <select id="e_group" value={form.group_id} onChange={(e) => setForm({ ...form, group_id: e.target.value })}>
              <option value="0">No group: solo provider</option>
              {groups?.map((g) => <option key={g.id} value={g.id}>{g.name}{g.npi ? " · NPI " + g.npi : ""}</option>)}
            </select>
          </div>
        </div>
        <div className="btns" style={{ marginTop: 14 }}>
          <button className="btn primary" disabled={busy === "save"} onClick={saveEdit}>Save profile</button>
          <button className="btn" onClick={() => setEditing(false)}>Cancel</button>
        </div>
      </div>
    ) : (
      <>
        <div className="pad">
          <div className="kv">
            <Kv k="Full legal name" v={p.name} />
            <Kv k="Professional suffix" v={p.suffix} />
            <Kv k="Specialty" v={p.specialty} />
            <Kv k="Provider NPI (individual)" v={p.npi} src={!p.npi_check ? "Not checked in NPPES" : { ok: "NPPES verified", warn: "NPPES: review differences", bad: "NPPES: problem" }[p.npi_check.result as "ok"]} miss={!p.npi_check || p.npi_check.result === "bad"} />
            <div><span>Group / practice</span><b>{p.group ? <Link href="/groups">{p.group.name}</Link> : "Solo: no group"}</b></div>
            <Kv k="Group NPI (organization)" v={p.group ? p.group.npi : "Not applicable"} src={p.group ? (p.group.npi_verified_at ? "NPPES verified" : "Not checked") : undefined} miss={!!p.group && !p.group.npi} />
            <Kv k="Practice state" v={p.state} />
            <Kv k="Email" v={p.email} />
            <Kv k="Phone" v={p.phone} />
            <Kv k="Fax" v={p.fax} />
            <div><span>SSN</span><b>{revealed ? revealed.ssn || "Not added" : p.ssn_masked || "Not added"}</b> {p.ssn_masked && <button className="btn sm" onClick={reveal}>{revealed ? "Hide" : "Reveal"}</button>}</div>
            <Kv k="Date of birth" v={revealed ? revealed.dob : p.dob_masked} />
            <Kv k="CAQH ID" v={p.caqh_id} />
            <Kv k="License #" v={lic?.number} src={ds(lic)} miss={!lic} />
            <Kv k="DEA #" v={dea?.number} src={ds(dea)} miss={!dea} />
            <Kv k="Board cert #" v={board?.number} src={ds(board)} miss={!board} />
            <Kv k="Malpractice policy" v={coi?.number} src={ds(coi)} miss={!coi} />
            <Kv k="Tax ID (TIN)" v={p.tin || p.group?.tin || meta.settings.default_tin} src={p.tin ? undefined : p.group?.tin ? "Group" : "Practice settings"} />
            <Kv k="Practice address" v={p.practice_address || p.group?.address || meta.settings.default_address} src={p.practice_address ? undefined : p.group?.address ? "Group" : "Practice settings"} />
          </div>
          <div className="btns" style={{ marginTop: 14 }}><button className="btn" onClick={startEdit}>Edit profile</button></div>
          <p className="small muted" style={{ margin: "10px 0 0" }}>SSN and date of birth are stored encrypted. Every Reveal is written to the audit log.</p>
        </div>
        <div className="pad" style={{ borderTop: "1px solid var(--line)" }}>
          <h3 style={{ marginBottom: 10 }}>Primary source verification</h3>
          <div className="grid g4">
            <div className="card pad" style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <i className="dot" style={{ background: !p.npi_check ? "#D97706" : { ok: "#16A34A", warn: "#D97706", bad: "#DC2626" }[p.npi_check.result as "ok"] }} />
              <div><b>NPPES NPI registry</b><div className="small muted">{!p.npi_check ? "Not checked yet" : { ok: "Matches", warn: "Differences to review", bad: "Problem found" }[p.npi_check.result as "ok"] + " · " + fmtDate(p.npi_check.checked_at)}</div></div>
            </div>
            {["State license board", "OIG exclusion list", "SAM.gov"].map((x) => (
              <div className="card pad" key={x} style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <i className="dot" style={{ background: "#CBD5E1" }} /><div><b>{x}</b><div className="small muted">Not connected yet: check by hand</div></div>
              </div>
            ))}
          </div>
          <div className="btns" style={{ marginTop: 12 }}>
            <button className="btn" disabled={busy === "npi" || !p.npi} onClick={async () => { const r = await run("npi", () => api(`/providers/${id}/verify-npi`, { method: "POST" }), (r) => r.message); if (r) setNpiResult(r); }}>
              {busy === "npi" ? "Checking NPPES…" : p.npi_check ? "Check NPPES again" : "Verify NPI with NPPES"}
            </button>
          </div>
          {npiResult && !npiResult.found && <div className="email" style={{ marginTop: 12 }}>{npiResult.message}</div>}
          {p.npi_check && <NpiChecks check={p.npi_check} />}
        </div>
      </>
    );
  } else if (tab === "checklist") {
    body = <ChecklistTab p={p} reload={reload} go={(k) => { setTab(k); history.replaceState(null, "", "?tab=" + k); }} />;
  } else if (tab === "licenses") {
    body = <LicensesTab p={p} reload={reload} />;
  } else if (tab === "education") {
    body = <EducationTab p={p} reload={reload} />;
  } else if (tab === "history") {
    body = <WorkHistoryTab p={p} setP={setP} />;
  } else if (tab === "disclosures") {
    body = <DisclosuresTab key={p.id} p={p} setP={setP} />;
  } else if (tab === "documents") {
    body = (
      <>
        <div className="pad"><DocUpload providerId={p.id} onUploaded={() => reload()} /></div>
        <div className="scroll">
          <table>
            <thead><tr><th>Document</th><th>Number</th><th>Expires</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {p.documents.map((d: any) => <DocRow key={d.id} d={d} onChange={reload} />)}
              {!p.documents.length && <tr><td colSpan={5} className="empty">No documents yet.</td></tr>}
            </tbody>
          </table>
        </div>
        {p.archived_documents?.length > 0 && (
          <details className="pad" style={{ borderTop: "1px solid var(--line)" }}>
            <summary>Archived documents ({p.archived_documents.length})</summary>
            <div className="list" style={{ marginTop: 8 }}>
              {p.archived_documents.map((d: any) => (
                <div className="item" key={d.id}>
                  <div className="grow"><b>{d.doc_type}</b> <span className="small muted">{d.filename}{d.number ? " · " + d.number : ""}</span>
                    <div className="small muted">Archived {fmtDate(d.archived_at)}{d.archived_by ? " by " + d.archived_by : ""}</div></div>
                  {d.has_file && <a className="btn sm" href={`/api/documents/${d.id}/file`} target="_blank" rel="noreferrer">View</a>}
                  <button className="btn sm" onClick={() => run("rd" + d.id, () => api(`/documents/${d.id}/restore`, { method: "POST" }), "Document restored")}>Restore</button>
                </div>
              ))}
            </div>
          </details>
        )}
        <ProviderLinks p={p} onApplied={reload} missing={meta.doc_types.filter((t) => t !== "Other" && !p.documents.some((d: any) => d.doc_type === t))} />
      </>
    );
  } else if (tab === "caqh") {
    const commercial = p.enrollments.filter((e: any) => meta.playbooks[e.payer].type === "Commercial");
    body = (
      <>
        <div className="pad grid g3">
          <div className="card pad"><div className="small muted">CAQH ID</div><b style={{ fontSize: 18 }}>{p.caqh_id || "Not added"}</b></div>
          <div className="card pad">
            <div className="small muted">Next re-attestation (every 120 days)</div>
            <div style={{ marginTop: 6 }}>{fmtDate(p.caqh_attest_due)} {p.caqh_attest_due && <ExpChip days={p.caqh_days_left} />}</div>
          </div>
          <div className="card pad">
            <div className="field"><label htmlFor="att">Record re-attestation due date</label>
              <div className="btns"><input id="att" type="date" value={attestDue} onChange={(e) => setAttestDue(e.target.value)} style={{ flex: 1 }} />
                <button className="btn sm" onClick={() => run("att", () => api(`/providers/${id}`, { method: "PATCH", body: { caqh_attest_due: attestDue } }), "Re-attestation date saved")}>Save</button></div>
            </div>
          </div>
        </div>
        <div className="pad btns" style={{ paddingTop: 0 }}>
          <button className="btn" disabled={!p.email} onClick={() => email.open({
            to: p.email, subject: "Please re-attest your CAQH profile",
            body: `Hello ${p.name},

Your CAQH ProView profile (ID ${p.caqh_id}) is due for re-attestation${p.caqh_attest_due ? " by " + fmtDate(p.caqh_attest_due) : ""}. Please sign in to proview.caqh.org, review your information and click Attest.

Thank you,
${meta.settings.company_name}`,
          }, () => run("attest", () => api(`/providers/${id}/caqh-attest-request`, { method: "POST" })))}>Email provider to re-attest</button>
          {email.dialog}
          <a className="btn" href="https://proview.caqh.org" target="_blank" rel="noreferrer">Open CAQH ProView ↗</a>
        </div>
        <div className="head" style={{ borderTop: "1px solid var(--line)" }}><h3>Payers authorized to view CAQH</h3><span className="small muted">Commercial payers read credentialing data from CAQH. The provider grants access in ProView; record each step here.</span></div>
        <div className="list">
          {commercial.map((e: any) => (
            <div className="item" key={e.payer + e.state}>
              <b style={{ width: 160 }}>{e.payer_name}</b>
              <div className="grow"><CaqhStatus pid={id} payer={e.payer} state={e.state} status={e.caqh_status} done={reload} /></div>
            </div>
          ))}
        </div>
      </>
    );
  } else if (tab === "enrollments") {
    const base = p.enrollments.filter((e: any) => !e.state);
    const extra = p.enrollments.filter((e: any) => e.state);
    const locked = base.filter((e: any) => e.stage >= 2 || e.denied || e.payer_provider_id).map((e: any) => e.payer);
    body = payerEdit ? (
      <>
        <div className="pad"><PayerPicker value={payerEdit} onChange={setPayerEdit} state={p.state} hasGroup={!!p.group} locked={locked} />
          <p className="small muted" style={{ marginTop: 12 }}>Unticking removes an enrollment that has not been sent for signature yet. Enrollments already in progress are kept.</p></div>
        <div className="pad btns" style={{ borderTop: "1px solid var(--line)" }}>
          <button className="btn" onClick={() => setPayerEdit(null)}>Cancel</button>
          <button className="btn primary" disabled={busy === "payers"} onClick={() => run("payers", () => api(`/providers/${id}/payers`, { method: "PUT", body: { payers: payerEdit } }),
            (r: any) => [r.added.length && `Added ${r.added.length}`, r.removed.length && `removed ${r.removed.length}`, r.kept.length && `kept ${r.kept.join(", ")} (already in progress)`].filter(Boolean).join(" · ") || "No changes").then((r: any) => r && setPayerEdit(null))}>Save payers</button>
        </div>
      </>
    ) : (
      <>
      <div className="pad btns" style={{ justifyContent: "space-between" }}>
        <span className="small muted">{base.length} payer{base.length === 1 ? "" : "s"} in {p.state || "the practice state"}{extra.length ? ` and ${extra.length} in other states` : ""}</span>
        <span className="btns">
          <button className="btn sm" onClick={() => setExtraForm(extraForm ? null : { payer: base[0]?.payer ?? 0, state: "" })}>Add another state</button>
          <button className="btn sm" onClick={() => setPayerEdit(base.map((e: any) => e.payer))}>Add or remove payers</button>
        </span>
      </div>
      {extraForm && (
        <div className="pad" style={{ borderTop: "1px solid var(--line)", display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
          <div className="small muted" style={{ flexBasis: "100%" }}>Use this when the provider also sees patients in another state, for example Medicare in Virginia as well as {p.state || "the practice state"}. Each state is tracked as its own enrollment.</div>
          <div className="field" style={{ minWidth: 240 }}><label htmlFor="xp">Payer</label>
            <select id="xp" value={extraForm.payer} onChange={(x) => setExtraForm({ ...extraForm, payer: +x.target.value })}>
              {meta.payers.map((n, j) => <option key={j} value={j}>{n}</option>)}
            </select></div>
          <div className="field" style={{ width: 110 }}><label htmlFor="xs">State</label>
            <input id="xs" maxLength={2} placeholder="VA" value={extraForm.state} onChange={(x) => setExtraForm({ ...extraForm, state: x.target.value.toUpperCase() })} /></div>
          <button className="btn primary" disabled={extraForm.state.length !== 2 || busy === "extra"} onClick={() => run("extra", () => api(`/providers/${id}/enrollments/extra`, { body: extraForm }), `Added ${meta.payers[extraForm.payer]} in ${extraForm.state}`).then((r: any) => r && setExtraForm(null))}>Add</button>
          <button className="btn" onClick={() => setExtraForm(null)}>Cancel</button>
        </div>
      )}
      <div className="list">
        {p.enrollments.map((e: any) => (
          <div className="item" key={e.payer + e.state}>
            <b style={{ width: 150 }}>{e.payer_name}</b>
            <TypeChip type={meta.playbooks[e.payer].type} />
            <div className="grow">
              <StageChip stage={e.stage} stages={meta.stages} />
              {e.denied && <> <span className="chip red">Denied</span></>}
              {e.stage >= 3 && e.stage < 5 && <span className="small muted"> day {e.days}</span>}
              {e.payer_provider_id && <span className="small muted"> · {e.payer_provider_id}</span>}
            </div>
            {e.state && e.stage < 2 && !e.denied && !e.payer_provider_id && <button className="btn sm" onClick={() => confirm(`Remove ${e.payer_name}?`) && run("rx", () => api(`/providers/${id}/enrollments/extra?payer=${e.payer}&state=${e.state}`, { method: "DELETE" }), "Removed")}>Remove</button>}
            <Link className="btn sm" href={e.href}>Open</Link>
          </div>
        ))}
        {!p.enrollments.length && <div className="empty">No payers yet: click “Add or remove payers”.</div>}
      </div>
      </>
    );
  } else {
    const acts = [...p.activity].sort((a: any, b: any) => (a.at < b.at ? 1 : -1));
    body = (
      <div className="list">
        {acts.length ? acts.map((a: any, i: number) => (
          <div className="item" key={i}><span className="small muted" style={{ width: 120 }}>{fmtDateTime(a.at)}</span><b style={{ width: 140 }}>{a.payer}</b><div className="grow">{a.text}</div><span className="small muted">{a.who}</span></div>
        )) : <div className="empty">No activity yet.</div>}
      </div>
    );
  }

  return (
    <>
      <div className="pagehead">
        <div><h1>{p.name}</h1><p className="sub">{p.specialty || "No specialty"} · NPI {p.npi || "Not added"} · {p.state || "Not added"}{p.group ? " · " + p.group.name : ""}{" "}
          <button className={"chip " + (p.file_summary.ready ? "green" : "amber")} style={{ cursor: "pointer" }} onClick={() => { setTab("checklist"); history.replaceState(null, "", "?tab=checklist"); }}>
            Credentialing file {p.file_summary.done}/{p.file_summary.total}{p.file_summary.ready ? ": ready" : ""}</button></p></div>
        <div className="btns">
          <Link className="btn" href="/providers">← All providers</Link>
          {p.archived_at ? <button className="btn primary" disabled={busy === "restore"} onClick={restore}>Restore provider</button> : <button className="btn danger" onClick={archive}>Archive</button>}
          <button className="btn primary" disabled={busy === "fill"} onClick={() => run("fill", () => api(`/enrollments/prefill-all?provider_id=${id}`, { method: "POST" }), (r) => r.count ? `AI pre-filled ${r.count} applications` : "No open applications to fill")}>AI pre-fill all open applications</button>
        </div>
      </div>
      {p.archived_at && <div className="banner amber" style={{ marginBottom: 14 }}><b>Archived on {fmtDate(p.archived_at)}.</b> This provider is hidden from lists and the work queue. Restore to work on it again.</div>}
      <section className="card">
        <div className="tabs" role="tablist">
          {TABS.map(([k, l]) => <button key={k} role="tab" className={tab === k ? "on" : ""} onClick={() => { setTab(k); history.replaceState(null, "", "?tab=" + k); }}>{l}</button>)}
        </div>
        {body}
      </section>
    </>
  );
}
