"use client";
import Link from "next/link";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { useApp, useCrumbs } from "@/lib/app-context";
import { ErrorBox, fmtDate, fmtDateTime, Loading, StageChip } from "@/lib/ui";

const KINDS: [string, string][] = [["received", "Application received"], ["info_request", "Asks for information"], ["approval", "Approved"], ["rejection", "Rejected"], ["panel_closed", "Panel closed"]];
const TABS: [string, string][] = [["new", "To review"], ["applied", "Applied"], ["dismissed", "Dismissed"]];

export default function InboxPage() {
  const { meta, toast, user, reloadMeta } = useApp();
  const [tab, setTab] = useState("new");
  const { data, error, reload } = useApi<any>(`/inbox?status=${tab}`);
  const [busy, setBusy] = useState("");
  useCrumbs(<>Inbox</>, "inbox");

  async function sync() {
    setBusy("sync");
    try { const r = await api("/inbox/sync", { method: "POST" }); toast(`Checked ${r.checked} new email${r.checked === 1 ? "" : "s"}, ${r.kept} about our providers`); reload(); }
    catch (e: any) { toast(e.message, true); } finally { setBusy(""); }
  }

  return (
    <>
      <div className="pagehead">
        <div><h1>Inbox</h1>
          <p className="sub">Payer emails matched to enrollments. Nothing changes on an enrollment until you click Apply. Emails that are not about our providers are skipped and not stored.</p></div>
        <div className="btns">
          {data?.last_sync && <span className="small muted">Last checked {fmtDateTime(data.last_sync)}</span>}
          <button className="btn primary" disabled={busy === "sync" || !data?.enabled || user.role === "viewer"} onClick={sync}>{busy === "sync" ? "Checking…" : "Check inbox now"}</button>
        </div>
      </div>
      {data && !data.enabled && (
        <section className="card pad small">
          Reading the inbox is off. {user.role === "admin" ? <>Turn it on in <Link href="/settings">Settings</Link>. </> : "An admin can turn it on in Settings. "}
          It reads the team mailbox set in backend/.env (IMAP must be on in Gmail) and only looks, it never deletes or marks emails.
        </section>
      )}
      <section className="card">
        <div className="tabs" role="tablist">{TABS.map(([k, l]) => <button key={k} role="tab" className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>
        {error ? <ErrorBox error={error} retry={reload} /> : !data ? <Loading /> : (
          <div className="list">
            {data.emails.map((m: any) => <Mail key={m.id} m={m} stages={meta.stages} done={() => { reload(); reloadMeta(); }} readOnly={tab !== "new" || user.role === "viewer"} />)}
            {!data.emails.length && <div className="empty">{tab === "new" ? "No payer emails to review." : "Nothing here yet."}</div>}
          </div>
        )}
      </section>
    </>
  );
}

function Mail({ m, stages, done, readOnly }: { m: any; stages: string[]; done: () => void; readOnly: boolean }) {
  const { toast } = useApp();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState(KINDS.some(([k]) => k === m.kind) ? m.kind : "");
  const [pid, setPid] = useState(m.extracted?.payer_provider_id || "");
  const [date, setDate] = useState(m.extracted?.effective_date || "");
  const [note, setNote] = useState(m.kind === "rejection" ? m.extracted?.reason || "" : "");
  const [busy, setBusy] = useState(false);
  async function run(fn: () => Promise<any>, msg?: string) {
    setBusy(true);
    try { const r = await fn(); toast(msg || r.message || "Saved"); done(); } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
  }
  const tone = m.confidence === "high" ? "green" : m.confidence === "medium" ? "amber" : "gray";
  return (
    <div className="item" style={{ alignItems: "flex-start", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", gap: 10, width: "100%", alignItems: "flex-start" }}>
        <span className="small muted" style={{ width: 120 }}>{fmtDateTime(m.received_at)}</span>
        <div className="grow">
          <b>{m.subject || "No subject"}</b> <span className="small muted">{m.from}</span>
          <div className="small">
            <span className="chip blue">{m.kind_label}</span>{" "}
            {m.provider_id ? <Link href={`/providers/${m.provider_id}`}>{m.provider_name}</Link> : "No provider"}
            {m.enrollment ? <> · <Link href={m.enrollment.href}>{m.enrollment.name}</Link> <StageChip stage={m.enrollment.stage} stages={stages} /></> : <> · <span className="chip red">Pick the enrollment</span></>}
            {" "}<span className={"chip " + tone}>{m.confidence} match</span>
          </div>
          {m.match_note && <div className="small muted">{m.match_note}</div>}
          {Object.values(m.extracted || {}).some(Boolean) && <div className="small muted">Found in the email: {Object.entries(m.extracted).filter(([, v]) => v).map(([k, v]) => `${k.replace(/_/g, " ")} ${v}`).join(", ")}</div>}
          {m.decided_by && <div className="small muted">{m.status === "applied" ? "Applied" : "Dismissed"} by {m.decided_by} {fmtDate(m.decided_at)}</div>}
        </div>
        <button className="btn sm" onClick={() => setOpen(!open)}>{open ? "Hide email" : "Read email"}</button>
      </div>
      {open && <div className="email small" style={{ width: "100%", whiteSpace: "pre-wrap", maxHeight: 320, overflow: "auto" }}>{m.body || "No text"}</div>}
      {!readOnly && (
        <div className="grid g4" style={{ width: "100%", alignItems: "end" }}>
          {m.options?.length > 0 && (
            <div className="field"><label>Enrollment</label>
              <select value={m.enrollment_id || ""} disabled={busy} onChange={(e) => run(() => api(`/inbox/${m.id}/match`, { body: { enrollment_id: e.target.value ? +e.target.value : null } }), "Enrollment picked")}>
                <option value="">Choose…</option>{m.options.map((o: any) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select></div>
          )}
          <div className="field"><label>Record on the enrollment</label>
            <select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Choose…</option>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
          {kind === "approval" && <>
            <div className="field"><label>Payer provider ID</label><input value={pid} onChange={(e) => setPid(e.target.value)} /></div>
            <div className="field"><label>Effective date</label><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          </>}
          <div className="field" style={{ gridColumn: kind === "approval" ? "1 / -1" : "auto" }}><label>{kind === "rejection" ? "Reason (required)" : "Note"}</label><input value={note} onChange={(e) => setNote(e.target.value)} /></div>
          <div className="btns" style={{ gridColumn: "1 / -1" }}>
            <button className="btn primary" disabled={busy || !kind || !m.enrollment_id || (kind === "rejection" && !note.trim()) || (kind === "approval" && !pid.trim() && !note.trim())}
              onClick={() => run(() => api(`/inbox/${m.id}/apply`, { body: { kind, payer_provider_id: pid, date, note } }))}>Apply</button>
            <button className="btn" disabled={busy} onClick={() => run(() => api(`/inbox/${m.id}/dismiss`, { method: "POST" }), "Dismissed")}>No change needed</button>
          </div>
        </div>
      )}
    </div>
  );
}
