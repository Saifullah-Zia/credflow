"use client";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { useApp, useCrumbs } from "@/lib/app-context";
import { CaqhStatus } from "@/components/caqh";
import { AddTask } from "@/components/tasks";
import { ErrorBox, ExpChip, fmtDate, fmtDateTime, Kv, Loading, StageChip, Stepper, TypeChip } from "@/lib/ui";

const FLOW = ["Data ready", "Signature", "Ready to submit", "Payer review", "Approved"];
const POS: Record<number, number> = { 0: 0, 1: 1, 2: 1, 7: 2, 3: 3, 4: 3, 5: 5, 6: 2, 8: 3 };
const TONE: Record<string, string> = { ok: "#16A34A", wait: "#D97706", no: "#CBD5E1" };

export default function EnrollmentPage() {
  const { pid, payer } = useParams<{ pid: string; payer: string }>();
  const j = +payer;
  const st = (useSearchParams().get("state") || "").toUpperCase();
  const q = st ? `?state=${st}` : "";
  const { meta, toast, reloadMeta } = useApp();
  const { data: e, error, reload } = useApi<any>(`/enrollments/${pid}/${payer}${q}`);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [date, setDate] = useState("");
  const [payerId, setPayerId] = useState("");
  const [panel, setPanel] = useState<"" | "approve" | "deny" | "panel">("");
  const [ref, setRef] = useState("");
  const [noRef, setNoRef] = useState(false);
  const [said, setSaid] = useState("");
  useCrumbs(e ? <><Link href="/enrollments">Enrollments</Link> / <Link href={"/providers/" + pid}>{e.provider.name}</Link> / {e.payer_name}</> : null, e ? e.provider.name + j + st : "");

  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!e) return <Loading />;

  async function act(action: string, extra: Record<string, any> = {}) {
    setBusy(action);
    try {
      const r = await api(`/enrollments/${pid}/${payer}/action${q}`, { body: { action, note, date: date || null, payer_provider_id: payerId, reference: ref, no_reference: noRef, ...extra } });
      toast(r.message);
      setNote(""); setDate(""); setPayerId(""); setPanel(""); setRef(""); setNoRef(false); setSaid("");
      await reload();
      reloadMeta();
    } catch (err: any) { toast(err.message, true); } finally { setBusy(""); }
  }
  async function fu(path: string, msg: string) {
    setBusy(path);
    try { await api(`/followups/${e.followup.id}/${path}`, { method: "POST" }); toast(msg); await reload(); reloadMeta(); } catch (err: any) { toast(err.message, true); } finally { setBusy(""); }
  }

  const pb = meta.playbooks[j];
  const pos = POS[e.stage] ?? 0;
  const rejected = e.stage === 8;
  const lastReason = rejected ? e.events.find((ev: any) => ev.text.startsWith("Denied by"))?.text : "";
  const closed = e.stage === 6;
  const in6 = (() => { const d = new Date(); d.setMonth(d.getMonth() + 6); return d.toISOString().slice(0, 10); })();
  const wait = e.stage === 3 || e.stage === 4;

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>{e.provider.name} → {e.payer_name}</h1>
          <p className="sub">NPI {e.provider.npi || "Not added"} · <StageChip stage={e.stage} stages={meta.stages} />{e.denied && !rejected && <> <span className="chip red">Rejected before</span></>}
            {e.payer_status && (e.stage === 3 || e.stage === 4) && <> <span className={"chip " + (e.payer_status === "info_requested" ? "red" : "blue")}>{meta.payer_status[e.payer_status]}</span></>}
            {e.submission_ref && <> · Reference <b>{e.submission_ref}</b></>}
            {e.payer_provider_id && <> · Payer provider ID <b>{e.payer_provider_id}</b></>}{e.effective_on && <> · Effective {fmtDate(e.effective_on)}</>}{e.recred_due && e.stage === 5 && <> · Re-credentialing due {fmtDate(e.recred_due)} <ExpChip days={e.recred_days} /></>}
            {e.submitted_on && e.stage < 5 && <> · Submitted {fmtDate(e.submitted_on)} (day {e.days})</>}
            {e.signature_sent_on && <> · Signature sent {fmtDate(e.signature_sent_on)}</>}{e.signature_received_on && <> · Signed {fmtDate(e.signature_received_on)}</>}</p>
        </div>
        <div className="btns noprint">
          <Link className="btn" href="/enrollments">← Board</Link>
          {(() => { const sib: any[] = e.siblings || []; const k = sib.findIndex((x) => x.payer === j && x.state === e.state); const prev = k > 0 ? sib[k - 1] : null; const next = k >= 0 && k < sib.length - 1 ? sib[k + 1] : null; return <>
            {prev && <Link className="btn" href={prev.href}>‹ {prev.name}</Link>}
            {next && <Link className="btn" href={next.href}>{next.name} ›</Link>}</>; })()}
        </div>
      </div>
      <section className="card noprint"><Stepper steps={FLOW} pos={pos} /></section>
      <section className="card noprint">
        <div className="head"><h3>Playbook: {pb.channel}</h3><div className="btns"><TypeChip type={pb.type} /><Link className="btn sm" href={"/playbooks/" + j}>Open playbook</Link></div></div>
        <div className="pad" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div className="small muted">{pb.portal}{e.medicaid_state && <> · <b>{e.enroll_state}: {e.medicaid_state[1]}</b></>}</div>
          {e.state_note && <div className="email small"><b>{e.state_note.state} note:</b> {e.state_note.text}{" "}
            {e.state_note.verified ? <span className={"chip " + (e.state_note.stale ? "amber" : "green")}>{e.state_note.stale ? "Checked over a year ago" : "Checked " + fmtDate(e.state_note.verified_on)}</span> : <span className="chip gray">Not checked with the payer</span>}</div>}
          {e.stage === 5 && (
            <div className="btns small">
              <span>Re-credentialing / revalidation due (every {e.recred_years} years):</span>
              <input type="date" defaultValue={e.recred_due || ""} id="rcd" style={{ height: 32, border: "1px solid #CBD5E1", borderRadius: 8, padding: "0 8px" }} />
              <button className="btn sm" onClick={() => act("set_recred", { date: (document.getElementById("rcd") as HTMLInputElement).value })}>Save</button>
            </div>
          )}
          <div className="small"><b>Next step:</b> {e.stage === 5 ? "Done: track recredentialing. " + pb.recred : pb.steps[Math.min(pos, 4)]}</div>
          {pb.type === "Commercial" && (
            <div className="small"><b>CAQH access for {meta.payers[j]}:</b> <CaqhStatus pid={pid} payer={j} state={e.state} status={e.caqh_status} done={reload} /></div>
          )}
        </div>
      </section>
      {(e.links?.length > 0 || e.apply_steps?.length > 0) && (
        <section className="card noprint">
          <div className="head"><h3>Where &amp; how to apply</h3><span className="small muted">Official pages: they open in a new tab</span></div>
          <div className="pad" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div className="btns">{e.links.map((l: any) => <a key={l.url} className="btn sm" href={l.url} target="_blank" rel="noreferrer">{l.label} ↗</a>)}</div>
            {e.apply_steps?.length > 0 && <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.6 }}>{e.apply_steps.map((x: string, i: number) => <li key={i}>{x}</li>)}</ol>}
          </div>
        </section>
      )}
      <div className="split">
        <div className="main" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <section className="card">
            <div className="head">
              <h3>Application data {e.form ? <span className="chip teal">From the master profile</span> : <span className="chip gray">Not filled yet</span>}</h3>
              {e.form && <span className="btns noprint"><a className="btn sm primary" href={`/api/enrollments/${pid}/${payer}/package${q}`} title="PDF of the values below, plus the provider's current documents">Download package (ZIP)</a><button className="btn sm" onClick={() => window.print()}>Print</button></span>}
            </div>
            {e.form ? (
              <div className="pad">
                <div className="kv">{e.form.map((f: any) => <Kv key={f.label} k={f.label} v={f.value} src={f.source} miss={!f.value} />)}</div>
                <p className="small muted noprint" style={{ margin: "12px 0 0" }}>Copy these values into the payer portal or form. Values marked red are missing: upload the document or fill the profile.</p>
              </div>
            ) : <div className="empty">Click <b>Prepare application data</b> to fill this in from the master profile.</div>}
          </section>
          {e.followup && (
            <section className="card noprint">
              <div className="head"><h3>Follow-up draft</h3><span className="chip amber">Waiting for your approval</span></div>
              <div className="pad" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div className="email">{e.followup.text}</div>
                <div className="btns">
                  {meta.email_live
                    ? <Link className="btn primary" href="/followups">Review &amp; send</Link>
                    : <><button className="btn dark" disabled={!!busy} onClick={async () => { await navigator.clipboard?.writeText(e.followup.text).catch(() => {}); fu("send", "Approved: email text copied to clipboard"); }}>Approve & copy</button>
                      <Link className="btn" href="/followups">Edit in Follow-ups</Link></>}
                  <button className="btn danger" disabled={!!busy} onClick={() => fu("discard", "Draft discarded")}>Discard</button>
                </div>
              </div>
            </section>
          )}
          <PayerEmails eid={e.id} />
          <section className="card noprint">
            <div className="head"><h3>History</h3></div>
            <div className="list">
              {e.events.length ? e.events.map((ev: any, i: number) => (
                <div className="item" key={i}><span className="small muted" style={{ width: 110 }}>{fmtDateTime(ev.at)}</span><div className="grow">{ev.text}</div><span className="small muted">{ev.who}</span></div>
              )) : <div className="empty">No activity yet.</div>}
            </div>
          </section>
        </div>
        <aside className="aside card noprint">
          <div className="head"><h3>Checklist</h3></div>
          <div className="pad" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {e.checks.map((k: any) => (
              <div key={k.label} style={{ display: "flex", gap: 10, alignItems: "center" }}><i className="dot" style={{ background: TONE[k.tone] }} /><span style={{ flex: 1 }}>{k.label}</span><span className="small muted">{k.status}</span></div>
            ))}
            <div style={{ borderTop: "1px solid var(--line)", margin: "6px 0 0", paddingTop: 14, display: "flex", flexDirection: "column", gap: 10 }}>
              {e.stage === 0 && <button className="btn primary" disabled={!!busy} onClick={() => act("prefill")}>Prepare application data</button>}
              {e.stage === 1 && (
                <>
                  <button className="btn primary" disabled={!!busy} onClick={() => act("send_signature")}>Sent to the provider for signature</button>
                  <button className="btn" disabled={!!busy} onClick={() => act("no_signature")}>No signature needed for this one</button>
                </>
              )}
              {e.stage === 2 && (
                <>
                  <div className="field"><label htmlFor="sg">Date signed</label><input id="sg" type="date" value={date} onChange={(x) => setDate(x.target.value)} /></div>
                  <button className="btn primary" disabled={!!busy} onClick={() => act("signature_received")}>Signature received</button>
                </>
              )}
              {e.stage === 7 && (
                <>
                  <div className="field"><label htmlFor="sd">Submission date</label><input id="sd" type="date" value={date} onChange={(x) => setDate(x.target.value)} /></div>
                  <div className="field"><label htmlFor="sr">Confirmation or tracking number from the payer</label><input id="sr" value={ref} disabled={noRef} onChange={(x) => setRef(x.target.value)} placeholder="Example: PECOS web tracking ID" /></div>
                  <label className="small" style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={noRef} onChange={(x) => { setNoRef(x.target.checked); if (x.target.checked) setRef(""); }} /> The payer gave no number. I confirm it was submitted.</label>
                  <div className="field"><label htmlFor="sn">Note (optional)</label><input id="sn" value={note} onChange={(x) => setNote(x.target.value)} placeholder="Portal used, who you spoke with" /></div>
                  <button className="btn primary" disabled={!!busy || (!ref.trim() && !noRef)} onClick={() => act("submit")}>Save as submitted</button>
                </>
              )}
              {wait && !panel && (
                <>
                  <div className="field"><label htmlFor="cs">What did the payer say?</label>
                    <select id="cs" value={said} onChange={(x) => setSaid(x.target.value)}>
                      <option value="">Choose…</option>
                      {Object.entries(meta.payer_status).map(([k, l]) => <option key={k || "none"} value={k || "none"}>{l}</option>)}
                    </select></div>
                  <div className="field"><label htmlFor="cn">Details (optional)</label><textarea id="cn" rows={2} value={note} onChange={(x) => setNote(x.target.value)} placeholder="Example: Checked in Availity, no missing items. Rep Maria, ref 12345" /></div>
                  <button className="btn primary" disabled={!!busy || !said} onClick={() => act("check", { payer_status: said === "none" ? "" : said })}>Record status check</button>
                  {!e.followup && <button className="btn" disabled={!!busy} onClick={() => act("draft_followup")}>{busy === "draft_followup" ? "Drafting…" : "Draft follow-up email"}</button>}
                  <div className="btns"><button className="btn" onClick={() => setPanel("approve")}>Approved…</button><button className="btn danger" onClick={() => setPanel("deny")}>Rejected…</button><button className="btn" onClick={() => { setPanel("panel"); setDate(in6); }}>Panel closed…</button></div>
                </>
              )}
              {wait && panel === "approve" && (
                <>
                  <div className="field"><label htmlFor="pi">Payer provider ID / PTAN</label><input id="pi" value={payerId} onChange={(x) => setPayerId(x.target.value)} /></div>
                  <div className="field"><label htmlFor="ed">Effective date</label><input id="ed" type="date" value={date} onChange={(x) => setDate(x.target.value)} /></div>
                  <div className="field"><label htmlFor="an">How was it confirmed?{payerId.trim() ? " (optional)" : ""}</label><input id="an" value={note} onChange={(x) => setNote(x.target.value)} placeholder="Example: Approval letter dated 12/01, saved in documents" /></div>
                  <div className="btns"><button className="btn primary" disabled={!!busy || (!payerId.trim() && !note.trim())} onClick={() => act("approve")}>Save approval</button><button className="btn" onClick={() => setPanel("")}>Cancel</button></div>
                </>
              )}
              {wait && panel === "deny" && (
                <>
                  <div className="field"><label htmlFor="dn">Reason</label><textarea id="dn" rows={2} value={note} onChange={(x) => setNote(x.target.value)} /></div>
                  <div className="btns"><button className="btn danger" disabled={!!busy || !note.trim()} onClick={() => act("deny")}>Record rejection</button><button className="btn" onClick={() => setPanel("")}>Cancel</button></div>
                </>
              )}
              {[0, 1, 2, 7].includes(e.stage) && !panel && <button className="btn sm" style={{ alignSelf: "flex-start" }} onClick={() => { setPanel("panel"); setDate(in6); }}>Payer says the panel is closed…</button>}
              {panel === "panel" && (
                <div className="card pad" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <b>Panel closed</b>
                  <span className="small muted">The payer is not taking new providers in this network right now. Follow-ups stop, and the dashboard reminds you to ask again.</span>
                  <div className="field"><label htmlFor="pcn">What did the payer say? (optional)</label><textarea id="pcn" rows={2} value={note} onChange={(x) => setNote(x.target.value)} placeholder="Example: Rep Maria said the behavioral health panel is full in Montgomery County. Ref #12345" /></div>
                  <div className="field"><label htmlFor="pcd">Ask again on</label><input id="pcd" type="date" value={date} onChange={(x) => setDate(x.target.value)} /></div>
                  <div className="btns"><button className="btn primary" disabled={!!busy} onClick={() => act("panel_closed")}>Save as panel closed</button><button className="btn" onClick={() => { setPanel(""); setDate(""); }}>Cancel</button></div>
                </div>
              )}
              {closed && !panel && (
                <div className="card pad" style={{ display: "flex", flexDirection: "column", gap: 10, background: "#F5F3FF" }}>
                  <span className="chip s6" style={{ alignSelf: "flex-start" }}>Panel closed</span>
                  <span>Ask again on <b>{e.retry_on ? fmtDate(e.retry_on) : "no date set"}</b>{e.retry_on && <> <ExpChip days={e.retry_days} /></>}</span>
                  <div className="field"><label htmlFor="rd">Change the date</label>
                    <div className="btns"><input id="rd" type="date" value={date} onChange={(x) => setDate(x.target.value)} style={{ flex: 1 }} />
                      <button className="btn sm" disabled={!date || !!busy} onClick={() => act("set_retry")}>Save</button></div></div>
                  <button className="btn primary" disabled={!!busy} onClick={() => confirm("The panel is open again? This starts a new application from Not started.") && act("reopen")}>Panel is open again, start over</button>
                </div>
              )}
              {e.stage === 5 && <span className="chip green" style={{ alignSelf: "flex-start" }}>Enrollment complete</span>}
              {rejected && !panel && (
                <div className="card pad" style={{ display: "flex", flexDirection: "column", gap: 10, background: "#FEF2F2" }}>
                  <span className="chip s8" style={{ alignSelf: "flex-start" }}>Rejected</span>
                  {lastReason && <span className="small">{lastReason}</span>}
                  <button className="btn primary" disabled={!!busy} onClick={() => confirm("Start a new application for this payer? The history stays.") && act("reopen")}>Start a new application</button>
                </div>
              )}
              <AddTask title={`${e.provider.name}, ${e.payer_name}: `} link={e.href} providerId={e.provider.id} />
              <p className="small muted" style={{ margin: 0 }}>These buttons record what you did. The app does not send, sign or submit anything to the payer for you.</p>
              {busy && <div className="ai"><div className="spin" /><span>Working…</span></div>}
              <details>
                <summary>Correct the stage by hand</summary>
                <div className="btns" style={{ marginTop: 8 }}>
                  {meta.stage_order.map((i) => meta.stages[i]).map((s) => [s, meta.stages.indexOf(s)] as const).map(([s, i]) => i !== e.stage && <button key={s} className="btn sm" onClick={() => i === 6 ? (setPanel("panel"), setDate(in6)) : confirm(`Set stage to "${s}"?`) && act("set_stage", { stage: i })}>{s}</button>)}
                </div>
              </details>
            </div>
          </div>
        </aside>
      </div>
    </>
  );
}

function PayerEmails({ eid }: { eid: number }) {
  const { data } = useApi<any[]>(`/enrollment-emails/${eid}`);
  if (!data?.length) return null;
  return (
    <section className="card noprint">
      <div className="head"><h3>Payer emails</h3><Link className="btn sm" href="/inbox">Open inbox</Link></div>
      <div className="list">
        {data.map((m: any) => (
          <div className="item" key={m.id} style={{ alignItems: "flex-start" }}>
            <span className="small muted" style={{ width: 110 }}>{fmtDateTime(m.received_at)}</span>
            <div className="grow"><b>{m.subject || "No subject"}</b> <span className="small muted">{m.from} · {m.kind_label}</span>
              {m.match_note && <div className="small muted">{m.match_note}</div>}</div>
            <span className={"chip " + (m.status === "applied" ? "green" : m.status === "dismissed" ? "gray" : "amber")}>{m.status === "applied" ? "Applied" : m.status === "dismissed" ? "Dismissed" : "To review"}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
