"use client";
import Link from "next/link";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { useApp } from "@/lib/app-context";
import { useProviderEmail } from "@/components/email";
import { ErrorBox, ExpChip, fmtDate, Loading } from "@/lib/ui";

export default function Expirables() {
  const { toast, meta } = useApp();
  const { data, error, reload } = useApi<any[]>("/expirables");
  const [renew, setRenew] = useState<{ id: number; date: string } | null>(null);
  const email = useProviderEmail();
  const { data: recred } = useApi<any[]>("/recredentialing");

  async function markRequested(d: any, msg?: string) {
    try { await api(`/documents/${d.id}/request-renewal`, { method: "POST" }); reload(); if (msg) toast(msg); } catch (e: any) { toast(e.message, true); }
  }
  function request(d: any) {
    if (!d.provider_email) return markRequested(d, "Marked as requested. This provider has no email on file.");
    email.open({
      to: d.provider_email, subject: `Renewed ${d.doc_type} needed`,
      body: `Hello ${d.provider_name},

Your ${d.doc_type}${d.number ? " (" + d.number + ")" : ""} ${d.days_left < 0 ? "expired on" : "expires on"} ${fmtDate(d.expires_on)}. Please send us the renewed document as soon as you have it so your payer enrollments stay active.

Thank you,
${meta.settings.company_name}`,
    }, () => markRequested(d));
  }
  async function requestAll() {
    try { const r = await api("/expirables/request-all", { method: "POST" }); toast(`${r.count} documents marked as requested`); reload(); } catch (e: any) { toast(e.message, true); }
  }
  async function saveRenewal() {
    if (!renew?.date) return toast("Pick the new expiry date", true);
    try { await api(`/documents/${renew.id}`, { method: "PATCH", body: { expires_on: renew.date } }); toast("New expiry date saved"); setRenew(null); reload(); } catch (e: any) { toast(e.message, true); }
  }

  if (error) return <ErrorBox error={error} retry={reload} />;
  if (!data) return <Loading />;
  const groups: [string, (d: any) => boolean][] = [["Expired", (d) => d.days_left < 0], ["Next 30 days", (d) => d.days_left >= 0 && d.days_left <= 30], ["31 to 60 days", (d) => d.days_left > 30 && d.days_left <= 60], ["61 to 120 days", (d) => d.days_left > 60]];

  return (
    <>
      {email.dialog}
      <div className="pagehead">
        <div><h1>Expirables</h1><p className="sub">Licenses, DEA, board certificates, malpractice policies and CAQH attestations expiring in the next 120 days.</p></div>
        <button className="btn primary" onClick={requestAll}>Mark all as requested</button>
      </div>
      {groups.map(([t, fn]) => {
        const r = data.filter(fn);
        if (t === "Expired" && !r.length) return null;
        return (
          <section className="card" key={t}>
            <div className="head"><h3>{t} ({r.length})</h3></div>
            <div className="list">
              {r.length ? r.map((d) => (
                <div className="item" key={d.id} style={{ flexWrap: "wrap" }}>
                  <ExpChip days={d.days_left} />
                  <div className="grow"><Link href={`/providers/${d.provider_id}?tab=documents`}><b>{d.provider_name}</b></Link>: {d.doc_type} <span className="small muted">({fmtDate(d.expires_on)})</span>{d.renewal_requested && <> <span className="chip blue">Renewal requested</span></>}</div>
                  {renew && renew.id === d.id ? (
                    <div className="btns">
                      <input type="date" value={renew.date} onChange={(e) => setRenew({ id: d.id, date: e.target.value })} aria-label="New expiry date" style={{ height: 32 }} />
                      <button className="btn sm primary" onClick={saveRenewal}>Save</button><button className="btn sm" onClick={() => setRenew(null)}>Cancel</button>
                    </div>
                  ) : (
                    <div className="btns">
                      <button className="btn sm" onClick={() => request(d)}>{d.renewal_requested ? "Email again" : "Email provider"}</button>
                      <button className="btn sm" onClick={() => setRenew({ id: d.id, date: "" })}>Record renewal</button>
                    </div>
                  )}
                </div>
              )) : <div className="empty">Nothing in this window.</div>}
            </div>
          </section>
        );
      })}
      <p className="small muted">“Email provider” opens a ready-made email in your mail app. You can also upload the renewed document on the provider's Documents tab and AI will read the new expiry date.</p>
      <section className="card">
        <div className="head"><h3>Re-credentialing &amp; revalidation (next 180 days)</h3><span className="small muted">Set when an enrollment is approved: Medicare every 5 years, commercial payers about every 3. Start 90 to 120 days ahead.</span></div>
        <div className="list">
          {recred?.length ? recred.map((r) => (
            <div className="item" key={r.id}>
              <div className="grow"><b>{r.provider_name}</b> · {r.payer_name}{r.payer_provider_id ? " · ID " + r.payer_provider_id : ""}</div>
              <span className="small">{fmtDate(r.recred_due)}</span> <ExpChip days={r.recred_days} />
              <Link className="btn sm" href={r.href}>Open</Link>
            </div>
          )) : <div className="empty">No re-credentialing due in the next 180 days.</div>}
        </div>
      </section>
    </>
  );
}
