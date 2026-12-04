"use client";
import Link from "next/link";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { useApp } from "@/lib/app-context";
import { ErrorBox, fmtDateTime, Loading } from "@/lib/ui";

export default function FollowUps() {
  const { toast, reloadMeta, meta } = useApp();
  const { data, error, reload, setData } = useApi<any[]>("/followups");
  const [busy, setBusy] = useState<number | null>(null);
  const [to, setTo] = useState<Record<number, string>>({});

  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Loading />;
  const pend = data.filter((f) => f.status === "pending");
  const manual = data.filter((f) => f.status === "approved_manual");
  const done = data.filter((f) => !["pending", "approved_manual"].includes(f.status));
  const LOOK: Record<string, [string, string]> = { sent: ["green", "Sent by email"], sent_manual: ["green", "Sent by hand"], discarded: ["gray", "Discarded"] };

  const toOf = (f: any) => to[f.id] ?? meta.payer_emails?.[f.payer] ?? "";
  async function call(id: number, path: string, msg: string, body?: any) {
    setBusy(id);
    try { await api(`/followups/${id}/${path}`, { method: "POST", body }); toast(msg); await reload(); reloadMeta(); } catch (e: any) { toast(e.message, true); } finally { setBusy(null); }
  }
  async function saveText(f: any) {
    try { await api(`/followups/${f.id}`, { method: "PATCH", body: { text: f.text } }); } catch (e: any) { toast(e.message, true); }
  }
  async function approve(f: any) {
    await saveText(f);
    await navigator.clipboard?.writeText(f.text).catch(() => {});
    call(f.id, "send", "Approved and copied. Paste it into your email or the payer portal, then click I sent it.");
  }
  async function approveSend(f: any) {
    const addr = toOf(f).trim();
    if (!addr) return toast(`Enter ${f.payer_name}'s email address first`, true);
    if (!confirm(`Send this email to ${addr} from ${meta.email_from}?`)) return;
    await saveText(f);
    call(f.id, "send", `Email sent to ${addr}`, { to: addr });
  }
  async function approveAll() {
    const ready = pend.filter((f) => meta.payer_emails?.[f.payer]).length;
    if (!confirm(meta.email_live
      ? `Send ${ready} of ${pend.length} drafts by email now? Drafts for payers with no saved email address are skipped.`
      : `Approve all ${pend.length} drafts? They move to "Approved, send by hand". Nothing is emailed.`)) return;
    try {
      const r = await api("/followups/send-all", { method: "POST" });
      const extra = [r.skipped ? `${r.skipped} skipped (no address)` : "", ...(r.failed || [])].filter(Boolean).join(" · ");
      toast(`${r.count} follow-ups ${meta.email_live ? "sent" : "approved"}${extra ? " · " + extra : ""}`, !!r.failed?.length);
      reload(); reloadMeta();
    } catch (e: any) { toast(e.message, true); }
  }

  return (
    <>
      <div className="pagehead">
        <div><h1>Follow-ups</h1><p className="sub">{meta.ai_live ? "AI drafts" : "The app drafts"} payer follow-ups when an application has no decision after 30 days. Nothing goes out until a person approves it.</p></div>
        {pend.length > 1 && <button className="btn primary" onClick={approveAll}>{meta.email_live ? "Send all" : "Approve all"} ({pend.length})</button>}
      </div>
      <section className="card">
        <div className="head"><h3>Waiting for approval ({pend.length})</h3><span className="small muted">{meta.email_live ? <>Emails go out from <b>{meta.email_from}</b> when you click Approve &amp; send.</> : "Email sending is not set up: approving copies the text so you can paste it."}</span></div>
        {pend.length ? pend.map((f) => (
          <div key={f.id} className="pad" style={{ borderBottom: "1px solid var(--line)", display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <div><b>{f.provider_name} → {f.payer_name}</b> <span className="small muted">· day {f.days} since submission · drafted by {f.drafted_by === "demo" || f.drafted_by === "template" ? "template" : f.drafted_by}</span></div>
              <Link className="small" href={f.href}>Open enrollment</Link>
            </div>
            {meta.email_live && (
              <div className="field"><label htmlFor={"to" + f.id}>To ({f.payer_name} provider enrollment email)</label>
                <input id={"to" + f.id} type="email" placeholder="e.g. enrollment@payer.com" value={toOf(f)} onChange={(e) => setTo({ ...to, [f.id]: e.target.value })} />
              </div>
            )}
            {f.last_error && <div className="small" style={{ color: "#B91C1C" }}>Last try failed. {f.last_error}</div>}
            <div className="field">
              <textarea rows={9} value={f.text} aria-label="Email draft"
                onChange={(e) => setData(data.map((x) => (x.id === f.id ? { ...x, text: e.target.value } : x)))}
                onBlur={() => saveText(f)} />
            </div>
            <div className="btns">
              {meta.email_live && <button className="btn primary" disabled={busy === f.id} onClick={() => approveSend(f)}>Approve &amp; send</button>}
              <button className={"btn " + (meta.email_live ? "" : "dark")} disabled={busy === f.id} onClick={() => approve(f)}>{meta.email_live ? "Approve & copy instead" : "Approve & copy"}</button>
              <button className="btn" disabled={busy === f.id} onClick={async () => { await saveText(f); call(f.id, "firmer", "Draft rewritten in a firmer tone"); }}>{busy === f.id ? "Working…" : "Make it firmer"}</button>
              <button className="btn danger" disabled={busy === f.id} onClick={() => call(f.id, "discard", "Draft discarded")}>Discard</button>
            </div>
          </div>
        )) : <div className="empty">No drafts waiting.</div>}
      </section>
      {manual.length > 0 && (
        <section className="card">
          <div className="head"><h3>Approved, send by hand ({manual.length})</h3><span className="small muted">These were approved but not emailed by the app. Send each one yourself, then click I sent it.</span></div>
          <div className="list">
            {manual.map((f) => (
              <div className="item" key={f.id}>
                <span className="chip amber">Not sent yet</span>
                <div className="grow">{f.provider_name} → {f.payer_name} <span className="small muted">· approved by {f.decided_by}</span></div>
                <button className="btn sm" onClick={() => navigator.clipboard?.writeText(f.text).then(() => toast("Email text copied"))}>Copy text</button>
                <button className="btn sm primary" disabled={busy === f.id} onClick={() => call(f.id, "sent-manually", "Marked as sent by hand")}>I sent it</button>
              </div>
            ))}
          </div>
        </section>
      )}
      <section className="card">
        <div className="head"><h3>History</h3></div>
        <div className="list">
          {done.length ? done.map((f) => (
            <div className="item" key={f.id}>
              <span className={"chip " + (LOOK[f.status]?.[0] || "gray")}>{LOOK[f.status]?.[1] || f.status}</span>
              <div className="grow">{f.provider_name} → {f.payer_name}{f.sent_to && <span className="small muted"> · to {f.sent_to}</span>}</div>
              <span className="small muted">{f.decided_by} · {fmtDateTime(f.decided_at)}</span>
            </div>
          )) : <div className="empty">Nothing sent yet.</div>}
        </div>
      </section>
    </>
  );
}
