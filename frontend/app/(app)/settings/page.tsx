"use client";
import QRCode from "qrcode";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { useApp } from "@/lib/app-context";
import { fmtDateTime } from "@/lib/ui";

const ROLES: [string, string][] = [["specialist", "Credentialing specialist"], ["admin", "Admin"], ["viewer", "View only"]];

export default function Settings() {
  const { user, meta, reloadMeta, toast, setUser } = useApp();
  const isAdmin = user.role === "admin";
  const s = meta.settings;
  const { data: users, reload: reloadUsers } = useApi<any[]>("/users");
  const { data: auditRows } = useApi<any[]>("/audit?limit=50");
  const { data: daily, reload: reloadDaily } = useApi<any>("/daily");
  const [running, setRunning] = useState(false);
  const [company, setCompany] = useState({ company_name: s.company_name, default_tin: s.default_tin, default_address: s.default_address });
  const [mfa, setMfa] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState("");
  const [pw, setPw] = useState({ current: "", new: "" });
  const [nu, setNu] = useState({ name: "", email: "", role: "specialist", password: "" });

  async function save(body: Record<string, any>, msg = "Setting saved") {
    try { await api("/settings", { method: "PATCH", body }); await reloadMeta(); toast(msg); } catch (e: any) { toast(e.message, true); }
  }
  async function startMfa() {
    try {
      const r = await api("/auth/mfa/setup", { method: "POST" });
      setMfa({ secret: r.secret, qr: await QRCode.toDataURL(r.otpauth_uri, { width: 180, margin: 1 }) });
    } catch (e: any) { toast(e.message, true); }
  }
  async function enableMfa() {
    try { setUser(await api("/auth/mfa/enable", { body: { code } })); setMfa(null); setCode(""); toast("Two-factor sign-in is on"); } catch (e: any) { toast(e.message, true); }
  }
  async function changePw() {
    try { await api("/auth/password", { body: pw }); setPw({ current: "", new: "" }); toast("Password changed"); } catch (e: any) { toast(e.message, true); }
  }
  async function addUser() {
    try { await api("/users", { body: nu }); setNu({ name: "", email: "", role: "specialist", password: "" }); reloadUsers(); toast("Team member added: give them the temporary password"); } catch (e: any) { toast(e.message, true); }
  }
  async function setRole(id: number, role: string) {
    try { await api(`/users/${id}/role`, { body: { role } }); reloadUsers(); toast("Role changed"); } catch (e: any) { toast(e.message, true); }
  }
  async function tempPw(u: any) {
    const p = prompt(`New temporary password for ${u.name} (10 or more characters). They must choose their own after signing in.`);
    if (!p) return;
    try { await api(`/users/${u.id}/temp-password`, { body: { password: p } }); reloadUsers(); toast("Temporary password set. Give it to them in person or by phone."); } catch (e: any) { toast(e.message, true); }
  }
  async function userAct(id: number, path: string, msg: string) {
    try { await api(`/users/${id}/${path}`, { method: "POST" }); reloadUsers(); toast(msg); } catch (e: any) { toast(e.message, true); }
  }

  const tg = (k: string, t: string, d: string) => (
    <label className="toggle"><div><b>{t}</b><div className="small muted">{d}</div></div>
      <input type="checkbox" disabled={!isAdmin} checked={s[k] === "true"} onChange={(e) => save({ [k]: e.target.checked })} /></label>
  );
  const fixed = (t: string, d: string) => (
    <div className="toggle"><div><b>{t}</b><div className="small muted">{d}</div></div><span className="chip green">Always on</span></div>
  );

  return (
    <>
      <div className="pagehead"><div><h1>Settings & security</h1><p className="sub">Your account, team, AI model, practice details and data protection.{!isAdmin && " Only admins can change workspace settings."}</p></div></div>
      <div className="split">
        <div className="main" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <section className="card">
            <div className="head"><h3>My account: {user.name}</h3><span className="small muted">{user.email}</span></div>
            <div className="pad" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <b>Two-factor sign-in</b> {user.mfa_enabled ? <span className="chip green">On</span> : <span className="chip red">Off</span>}
                {!user.mfa_enabled && !mfa && <div style={{ marginTop: 8 }}><button className="btn" onClick={startMfa}>Set up two-factor sign-in</button></div>}
                {mfa && (
                  <div style={{ display: "flex", gap: 16, marginTop: 10, flexWrap: "wrap", alignItems: "flex-start" }}>
                    <img src={mfa.qr} alt="QR code for your authenticator app" width={180} height={180} style={{ border: "1px solid var(--line)", borderRadius: 8 }} />
                    <div style={{ display: "flex", flexDirection: "column", gap: 8, flex: 1, minWidth: 220 }}>
                      <div className="small">1. Scan this with Google Authenticator, Microsoft Authenticator or 1Password.<br />Or type this key: <code id="mfa-secret">{mfa.secret}</code></div>
                      <div className="field"><label htmlFor="mc">2. Enter the 6-digit code it shows</label><input id="mc" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" /></div>
                      <div className="btns"><button className="btn primary" onClick={enableMfa}>Turn on</button><button className="btn" onClick={() => setMfa(null)}>Cancel</button></div>
                    </div>
                  </div>
                )}
              </div>
              <div className="grid g3" style={{ alignItems: "end" }}>
                <div className="field"><label htmlFor="pc">Current password</label><input id="pc" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></div>
                <div className="field"><label htmlFor="pn">New password (10+ characters)</label><input id="pn" type="password" autoComplete="new-password" value={pw.new} onChange={(e) => setPw({ ...pw, new: e.target.value })} /></div>
                <button className="btn" disabled={!pw.current || !pw.new} onClick={changePw}>Change password</button>
              </div>
            </div>
          </section>
          <section className="card">
            <div className="head"><h3>Team</h3></div>
            <div className="scroll">
              <table>
                <thead><tr><th>Name</th><th>Role</th><th>MFA</th><th>Last active</th>{isAdmin && <th></th>}</tr></thead>
                <tbody>
                  {(users || []).map((u) => (
                    <tr key={u.id} style={{ opacity: u.active ? 1 : 0.5 }}>
                      <td><b>{u.name}</b><div className="small muted">{u.email}</div></td>
                      <td>{isAdmin && u.id !== user.id
                        ? <select aria-label={"Role for " + u.name} value={u.role} onChange={(e) => setRole(u.id, e.target.value)}>{ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                        : ROLES.find(([k]) => k === u.role)?.[1] || u.role}{!u.active && " (deactivated)"}
                        {u.must_change_password && <div><span className="chip amber">Must choose a password</span></div>}</td>
                      <td><span className={"chip " + (u.mfa_enabled ? "green" : "gray")}>{u.mfa_enabled ? "On" : "Off"}</span></td>
                      <td>{fmtDateTime(u.last_active)}</td>
                      {isAdmin && <td><div className="btns">
                        {u.id !== user.id && <button className="btn sm" onClick={() => userAct(u.id, "toggle-active", u.active ? "Deactivated" : "Re-activated")}>{u.active ? "Deactivate" : "Re-activate"}</button>}
                        {u.locked && <button className="btn sm" onClick={() => userAct(u.id, "unlock", "Sign-in unlocked")}>Unlock</button>}
                        {u.id !== user.id && <button className="btn sm" onClick={() => tempPw(u)}>Temporary password</button>}
                        {u.mfa_enabled && <button className="btn sm" onClick={() => confirm("Reset this person's two-factor? They will need to set it up again.") && userAct(u.id, "reset-mfa", "Two-factor reset")}>Reset MFA</button>}
                      </div></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {isAdmin && (
              <div className="pad grid g5" style={{ borderTop: "1px solid var(--line)", alignItems: "end" }}>
                <div className="field"><label htmlFor="nn">Name</label><input id="nn" value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} /></div>
                <div className="field"><label htmlFor="ne">Email</label><input id="ne" type="email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} /></div>
                <div className="field"><label htmlFor="nr">Role</label><select id="nr" value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value })}>{ROLES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
                <div className="field"><label htmlFor="np">Temporary password</label><input id="np" value={nu.password} onChange={(e) => setNu({ ...nu, password: e.target.value })} /></div>
                <button className="btn primary" disabled={!nu.name || !nu.email || !nu.password} onClick={addUser}>+ Add member</button>
              </div>
            )}
          </section>
          <section className="card">
            <div className="head"><h3>Data protection</h3></div>
            {fixed("Encrypt sensitive fields and files", "SSN, date of birth, two-factor secrets and every uploaded file are encrypted with the key in backend/.env.")}
            {fixed("Audit log", "Sign-ins, reveals, file opens, uploads, setting changes and approvals are recorded.")}
            {fixed("Human approval before sending", "AI drafts emails; a person must approve before anything goes to a payer.")}
            {tg("mask_sensitive", "Mask date of birth", "Show only the birth year until someone clicks Reveal (logged). SSN is always masked.")}
            {tg("require_mfa", "Require two-factor sign-in", "Everyone without an authenticator app must set one up at their next sign-in before they can use the app.")}
          </section>
          <section className="card">
            <div className="head"><h3>Audit log (latest 50)</h3></div>
            <div className="list">
              {(auditRows || []).map((a, i) => (
                <div className="item" key={i}><span className="small muted" style={{ width: 120 }}>{fmtDateTime(a.at)}</span><b style={{ width: 130 }}>{a.who}</b><div className="grow">{a.action}</div><span className="small muted">{a.ip}</span></div>
              ))}
              {auditRows && !auditRows.length && <div className="empty">No events yet.</div>}
            </div>
          </section>
        </div>
        <div className="aside" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <section className="card">
            <div className="head"><h3>AI model</h3>{meta.ai_live ? <span className="chip green">Live</span> : <span className="chip amber">Demo mode</span>}</div>
            <div className="pad" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {Object.entries(meta.models).map(([k, v]) => (
                <label key={k} style={{ display: "flex", gap: 10, alignItems: "center", cursor: isAdmin ? "pointer" : "default" }}>
                  <input type="radio" name="model" disabled={!isAdmin} checked={s.ai_model === k} onChange={() => save({ ai_model: k }, "AI model: " + v.name)} style={{ accentColor: "#0F766E", width: 18, height: 18 }} />
                  <div><b>{v.name}</b><div className="small muted">${v.in} in / ${v.out} out per million tokens{k === "sonnet" ? " · recommended" : k === "haiku" ? " · cheapest, less accurate on scans" : " · most accurate"}</div></div>
                </label>
              ))}
              {!meta.ai_live && <p className="small muted" style={{ margin: 0 }}>Add <code>ANTHROPIC_API_KEY</code> to <code>backend/.env</code> and restart the backend to turn on AI.</p>}
            </div>
          </section>
          <section className="card">
            <div className="head"><h3>Daily check</h3><span className="small muted">Runs on its own every morning after 6:00</span></div>
            <div className="pad" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <span className="small">Each day the app drafts follow-up emails for applications with no answer after 30 days (they wait for approval, nothing is sent on its own) and counts expiring documents, CAQH dates, closed panels and re-credentialing.</span>
              <div className="small"><b>Last run:</b> {daily?.summary ? <>{fmtDateTime(daily.summary.at)}. {daily.summary.text.replace(/^Daily check: /, "")}</> : "Not run yet"}</div>
              {isAdmin && <button className="btn" style={{ alignSelf: "flex-start" }} disabled={running} onClick={async () => {
                setRunning(true);
                try { const r = await api("/daily/run", { method: "POST" }); toast(r.text); reloadDaily(); reloadMeta(); } catch (e: any) { toast(e.message, true); } finally { setRunning(false); }
              }}>{running ? "Running…" : "Run the daily check now"}</button>}
            </div>
          </section>
          <section className="card">
            <div className="head"><h3>Practice details</h3></div>
            <div className="pad" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="field"><label htmlFor="cn">Company name (used in emails)</label><input id="cn" disabled={!isAdmin} value={company.company_name} onChange={(e) => setCompany({ ...company, company_name: e.target.value })} /></div>
              <div className="field"><label htmlFor="ct">Default practice Tax ID (TIN)</label><input id="ct" disabled={!isAdmin} value={company.default_tin} onChange={(e) => setCompany({ ...company, default_tin: e.target.value })} /></div>
              <div className="field"><label htmlFor="ca">Default practice address</label><textarea id="ca" rows={2} disabled={!isAdmin} value={company.default_address} onChange={(e) => setCompany({ ...company, default_address: e.target.value })} /></div>
              {isAdmin && <button className="btn" onClick={() => save(company, "Practice details saved")}>Save</button>}
            </div>
          </section>
          <section className="card">
            <div className="head"><h3>Integrations</h3></div>
            <div className="list">
              {[["NPPES NPI registry", "Connected (public API)", "green"], ["Claude AI", meta.ai_live ? "Connected" : "Add API key", meta.ai_live ? "green" : "amber"],
                ["OIG / SAM.gov checks", "Planned", "gray"], ["CAQH ProView", "Manual (link)", "gray"], ["Payer portals (PECOS, Availity…)", "Manual", "gray"],
                ["Email sending", meta.email_live ? "Connected: " + meta.email_from : "Not set up: copy/paste", meta.email_live ? "green" : "gray"], ["E-signature", "Planned", "gray"]].map((x) => (
                <div className="item" key={x[0]}><div className="grow"><b>{x[0]}</b></div><span className={"chip " + x[2]}>{x[1]}</span></div>
              ))}
              {isAdmin && meta.email_live && (
                <div className="item"><div className="grow small muted">Check that email works: sends a test message to {meta.email_from}.</div>
                  <button className="btn sm" onClick={async () => {
                    try { const r = await api("/email/test", { method: "POST", body: {} }); toast("Test email sent to " + r.to.join(", ") + ". Check that inbox."); }
                    catch (e: any) { toast(e.message, true); }
                  }}>Send test email</button></div>
              )}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
