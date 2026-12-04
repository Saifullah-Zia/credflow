"use client";
import { useParams } from "next/navigation";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { fmtDate } from "@/lib/ui";

/** Public page a provider opens from their private upload link. No sign-in. */
export default function ProviderLinkPage() {
  const { token } = useParams<{ token: string }>();
  const [v, setV] = useState<any>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => api(`/public/links/${encodeURIComponent(token)}`).then(setV, (e) => setError(e.message)), [token]);
  useEffect(() => { load(); }, [load]);

  return (
    <div style={{ minHeight: "100vh", background: "var(--bg)", padding: "24px 14px" }}>
      <div style={{ maxWidth: 640, margin: "0 auto", display: "flex", flexDirection: "column", gap: 14 }}>
        <div>
          <div className="small muted">{v?.company || "Credentialing team"}</div>
          <h1 style={{ margin: "4px 0" }}>{v ? `Hello${v.first_name ? " " + v.first_name : ""}` : "Upload documents"}</h1>
          {v && <p className="small muted" style={{ margin: 0 }}>This private link works until {fmtDate(v.expires_at)}. Please do not forward it.</p>}
        </div>
        {error ? <section className="card pad"><b>{error}</b></section> : !v ? <section className="card pad">Loading…</section> : (
          <>
            {v.message && <section className="card pad" style={{ whiteSpace: "pre-wrap" }}>{v.message}</section>}
            {v.docs.length > 0 && (
              <section className="card">
                <div className="head"><h3>Documents we need</h3></div>
                <div className="list">{v.docs.map((d: any) => <DocLine key={d.type} token={token} d={d} done={load} />)}</div>
                <p className="small muted pad" style={{ margin: 0 }}>PDF, JPG or PNG. A clear phone photo is fine. Our team checks each file before using it.</p>
              </section>
            )}
            {v.questions.length > 0 && <Questions token={token} v={v} done={load} />}
            {v.enrollments.length > 0 && (
              <section className="card">
                <div className="head"><h3>Your insurance enrollments</h3></div>
                <div className="list">{v.enrollments.map((e: any, i: number) => (
                  <div className="item" key={i}><div className="grow">{e.payer}</div><span className="chip gray">{e.status}</span></div>
                ))}</div>
              </section>
            )}
            <p className="small muted" style={{ textAlign: "center" }}>Questions? Reply to the email this link came in or call the credentialing team.</p>
          </>
        )}
      </div>
    </div>
  );
}

function DocLine({ token, d, done }: { token: string; d: any; done: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  async function upload(f: File | undefined) {
    if (!f) return;
    setBusy(true); setErr(""); setMsg("");
    const form = new FormData();
    form.append("file", f);
    form.append("doc_type", d.type);
    try { await api(`/public/links/${encodeURIComponent(token)}/upload`, { form }); setMsg(`Received ${f.name}. Thank you.`); done(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  const id = "f" + d.type.replace(/\W/g, "");
  return (
    <div className="item" style={{ flexWrap: "wrap" }}>
      <div className="grow"><b>{d.type}</b>{d.received && <> <span className="chip green">Received</span></>}
        {msg && <div className="small" style={{ color: "#166534" }}>{msg}</div>}
        {err && <div className="small" style={{ color: "#991B1B" }}>{err}</div>}</div>
      <label htmlFor={id} className={"btn sm" + (d.received ? "" : " primary")} style={{ cursor: busy ? "wait" : "pointer" }}>{busy ? "Uploading…" : d.received ? "Send a newer copy" : "Upload"}</label>
      <input id={id} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/*" style={{ display: "none" }} disabled={busy}
        onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
    </div>
  );
}

function Questions({ token, v, done }: { token: string; v: any; done: () => void }) {
  const keys: string[] = v.questions.map((q: any) => q.key);
  const [a, setA] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState("");
  const set = (k: string) => (e: any) => setA({ ...a, [k]: e.target.value });
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setErr("");
    try { await api(`/public/links/${encodeURIComponent(token)}/answers`, { body: a }); setSent(true); done(); }
    catch (er: any) { setErr(er.message); } finally { setBusy(false); }
  }
  const f = (k: string, label: string, el: React.ReactNode) => <div className="field" key={k}><label htmlFor={"q" + k}>{label}</label>{el}</div>;
  return (
    <section className="card">
      <div className="head"><h3>A few questions</h3>{(v.answered || sent) && <span className="chip green">Answers received</span>}</div>
      <form className="pad" onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {(v.answered || sent) && <p className="small muted" style={{ margin: 0 }}>We have your answers. Sending again replaces them.</p>}
        {keys.includes("contact") && <>
          {f("phone", "Best phone number", <input id="qphone" type="tel" value={a.phone || ""} onChange={set("phone")} />)}
          {f("email", "Email", <input id="qemail" type="email" value={a.email || ""} onChange={set("email")} />)}
        </>}
        {keys.includes("address") && f("practice_address", "Practice address (street, suite, city, state, ZIP)", <input id="qpractice_address" value={a.practice_address || ""} onChange={set("practice_address")} />)}
        {keys.includes("caqh") && <>
          {f("caqh_id", "CAQH ProView ID", <input id="qcaqh_id" inputMode="numeric" value={a.caqh_id || ""} onChange={set("caqh_id")} />)}
          {f("caqh_attested", "When did you last attest in CAQH?", <input id="qcaqh_attested" type="date" value={a.caqh_attested || ""} onChange={set("caqh_attested")} />)}
        </>}
        {keys.includes("hospital") && f("hospital", "Hospital affiliations (name, city, your status)", <textarea id="qhospital" rows={3} value={a.hospital || ""} onChange={set("hospital")} />)}
        {keys.includes("other") && f("other", "Anything else we should know", <textarea id="qother" rows={3} value={a.other || ""} onChange={set("other")} />)}
        {err && <div className="small" style={{ color: "#991B1B" }}>{err}</div>}
        <div><button className="btn primary" disabled={busy || !Object.values(a).some((x) => x.trim())}>{busy ? "Sending…" : "Send answers"}</button></div>
      </form>
    </section>
  );
}
