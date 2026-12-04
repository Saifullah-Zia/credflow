"use client";
import QRCode from "qrcode";
import { useState } from "react";
import { api, useApi } from "@/lib/api";
import { useApp } from "@/lib/app-context";
import { fmtDateTime } from "@/lib/ui";

const ROLE_HELP: Record<string, string> = {
  admin: "Everything, including settings, roles and security",
  manager: "All providers, assignments, portals, mapping approvals and reports",
  specialist: "Works on providers (all, or only assigned ones when access is limited)",
  viewer: "Reads only; cannot change or fill anything",
};

export default function Settings() {
  const { user, meta, reloadMeta, toast, setUser } = useApp();
  const isAdmin = user.role === "admin";
  const isManager = isAdmin || user.role === "manager";
  const ROLES: [string, string][] = Object.entries(meta.roles || { admin: "Super admin", manager: "Manager", specialist: "Credentialing specialist", viewer: "View only" });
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
      <div className="pagehead"><div><h1>Settings & security</h1><p className="sub">Your account, team, AI model, practice details and data protection.{!isAdmin && " Only super admins can change workspace settings."}</p></div></div>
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
                        ? <select aria-label={"Role for " + u.name} title={ROLE_HELP[u.role]} value={u.role} onChange={(e) => setRole(u.id, e.target.value)}>{ROLES.map(([k, l]) => <option key={k} value={k} title={ROLE_HELP[k]}>{l}</option>)}</select>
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
          {isManager && <ProviderAccess isAdmin={isAdmin} />}
          <JobLog isAdmin={isAdmin} />
          {user.role !== "viewer" && <ExtensionSignIns isAdmin={isAdmin} />}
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
            <div className="head"><h3>Payer emails</h3></div>
            {tg("inbox_enabled", "Read payer emails", "Every 30 minutes the app looks at the team mailbox (read only, IMAP must be on in Gmail) and matches payer emails to enrollments on the Inbox page. Emails not about our providers are skipped. Nothing changes until a person clicks Apply.")}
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

function JobLog({ isAdmin }: { isAdmin: boolean }) {
  const { toast } = useApp();
  const { data, reload } = useApi<any>("/jobs");
  const [busy, setBusy] = useState(false);
  const tone: Record<string, string> = { done: "green", failed: "red", running: "amber" };
  return (
    <section className="card">
      <div className="head"><h3>Automatic jobs</h3>
        {isAdmin && <button className="btn sm" disabled={busy} onClick={async () => {
          setBusy(true);
          try { const r = await api("/jobs/weekly/run", { method: "POST" }); toast(r.text || "Weekly report made"); reload(); } catch (e: any) { toast(e.message, true); } finally { setBusy(false); }
        }}>{busy ? "Running…" : "Make the weekly report now"}</button>}</div>
      <p className="small muted pad" style={{ margin: 0, paddingBottom: 0 }}>The daily check runs each morning and the weekly report on Mondays. Each job runs once per day even if the server restarts; a failed job is tried up to 3 times and then shows here and on the dashboard.</p>
      {data?.weekly && <div className="pad small"><b>Last weekly report:</b> {data.weekly.text}</div>}
      <div className="scroll">
        <table>
          <thead><tr><th>Started</th><th>Job</th><th>Result</th><th>Tries</th><th>By</th></tr></thead>
          <tbody>
            {(data?.runs || []).map((r: any) => (
              <tr key={r.id}>
                <td className="small">{fmtDateTime(r.started_at)}</td><td>{r.job}</td>
                <td><span className={"chip " + (tone[r.status] || "gray")}>{r.status}</span> <span className="small muted">{r.error || r.summary}</span></td>
                <td>{r.attempts}</td><td className="small">{r.by}</td>
              </tr>
            ))}
            {data && !data.runs.length && <tr><td colSpan={5} className="empty">No jobs have run yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ProviderAccess({ isAdmin }: { isAdmin: boolean }) {
  const { meta, reloadMeta, toast } = useApp();
  const { data, reload } = useApi<any>("/access");
  const [open, setOpen] = useState<number | null>(null);
  const [pick, setPick] = useState<Set<number>>(new Set());
  const [q, setQ] = useState("");
  const mode = meta.provider_access || "all";
  async function setMode(m: string) {
    if (m === "assigned" && !confirm("Limit access to assigned providers? Credentialing specialists and view-only members will then see only the providers assigned to them below. Super admins and managers still see everyone.")) return;
    try { await api("/settings", { method: "PATCH", body: { provider_access: m } }); await reloadMeta(); reload(); toast(m === "assigned" ? "Access limited to assigned providers" : "Everyone can see all providers"); }
    catch (e: any) { toast(e.message, true); }
  }
  async function save(uid: number) {
    try { await api(`/users/${uid}/providers`, { method: "PUT", body: { provider_ids: [...pick] } }); setOpen(null); reload(); toast("Assignments saved"); }
    catch (e: any) { toast(e.message, true); }
  }
  const provs: any[] = data?.providers || [];
  const shown = provs.filter((p) => !q || `${p.name} ${p.state} ${p.specialty}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <section className="card">
      <div className="head"><h3>Provider access</h3><span className={"chip " + (mode === "assigned" ? "amber" : "green")}>{mode === "assigned" ? "Assigned providers only" : "All providers"}</span></div>
      <div className="pad" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="small">Choose who sees which providers, in the web app and in the Chrome extension. The server checks this on every request.</div>
        <div className="btns" role="radiogroup" aria-label="Provider access">
          <label className="small" style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="radio" name="pa" disabled={!isAdmin} checked={mode === "all"} onChange={() => setMode("all")} /> Everyone sees all providers</label>
          <label className="small" style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="radio" name="pa" disabled={!isAdmin} checked={mode === "assigned"} onChange={() => setMode("assigned")} /> Specialists and viewers see only assigned providers</label>
        </div>
        {!isAdmin && <div className="small muted">Only a super admin can switch this. Managers can set assignments.</div>}
        {mode === "all" && <div className="small muted">You can set assignments now. They take effect when access is limited, so nobody loses access before their list is ready.</div>}
      </div>
      <div className="scroll">
        <table>
          <thead><tr><th>Team member</th><th>Role</th><th>Providers</th><th></th></tr></thead>
          <tbody>
            {(data?.users || []).map((u: any) => (
              <tr key={u.id}>
                <td><b>{u.name}</b></td>
                <td className="small">{data.roles[u.role] || u.role}</td>
                <td className="small">{u.sees_all ? <span className="chip green">All (by role)</span>
                  : u.provider_ids.length ? `${u.provider_ids.length} assigned` : <span className={"chip " + (mode === "assigned" ? "red" : "gray")}>None assigned</span>}</td>
                <td>{!u.sees_all && <button className="btn sm" onClick={() => { setOpen(open === u.id ? null : u.id); setPick(new Set(u.provider_ids)); setQ(""); }}>{open === u.id ? "Close" : "Choose providers"}</button>}</td>
              </tr>
            )).flatMap((row: any, i: number) => {
              const u = data.users[i];
              return open === u.id ? [row, (
                <tr key={"pick" + u.id}><td colSpan={4}>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
                    <input aria-label="Filter providers" placeholder="Filter by name, state or specialty" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1 }} />
                    <button className="btn sm" onClick={() => setPick(new Set([...pick, ...shown.map((p) => p.id)]))}>Select shown</button>
                    <button className="btn sm" onClick={() => setPick(new Set([...pick].filter((id) => !shown.some((p) => p.id === id))))}>Clear shown</button>
                  </div>
                  <div style={{ maxHeight: 220, overflow: "auto", display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 4 }}>
                    {shown.map((p) => (
                      <label key={p.id} className="small" style={{ display: "flex", gap: 6, alignItems: "center" }}>
                        <input type="checkbox" checked={pick.has(p.id)} onChange={(e) => { const s = new Set(pick); if (e.target.checked) s.add(p.id); else s.delete(p.id); setPick(s); }} />
                        {p.name}<span className="muted">{p.state ? " · " + p.state : ""}</span></label>
                    ))}
                    {!shown.length && <span className="small muted">No providers match.</span>}
                  </div>
                  <div className="btns" style={{ marginTop: 8 }}><button className="btn primary sm" onClick={() => save(u.id)}>Save {pick.size} provider{pick.size === 1 ? "" : "s"} for {u.name}</button><button className="btn sm" onClick={() => setOpen(null)}>Cancel</button></div>
                </td></tr>
              )] : [row];
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ExtensionSignIns({ isAdmin }: { isAdmin: boolean }) {
  const { toast, meta, reloadMeta } = useApp();
  const { data, reload } = useApi<any>("/extension/sessions");
  const s = meta.settings;
  const [lim, setLim] = useState({ ext_session_hours: s.ext_session_hours || "8", ext_idle_minutes: s.ext_idle_minutes || "30" });
  async function act(path: string, msg: string) {
    try { const r = await api(path, { method: "POST" }); toast(typeof r?.revoked === "number" ? `${msg} (${r.revoked})` : msg); reload(); } catch (e: any) { toast(e.message, true); }
  }
  async function saveLimits() {
    try { await api("/settings", { method: "PATCH", body: { ext_session_hours: Number(lim.ext_session_hours), ext_idle_minutes: Number(lim.ext_idle_minutes) } }); await reloadMeta(); toast("Extension sign-in limits saved"); }
    catch (e: any) { toast(e.message, true); }
  }
  const rows: any[] = data?.sessions || [];
  return (
    <section className="card">
      <div className="head"><h3>Chrome extension sign-ins</h3></div>
      <p className="small muted pad" style={{ margin: 0, paddingBottom: 0 }}>Team members sign in inside the extension with their CredFlow email, password and two-factor code. A sign-in ends after the set number of hours, after the idle time, when the computer locks, or when it is ended here. The extension never gets SSN, date of birth or bank details and never submits anything.{isAdmin ? " You see everyone's sign-ins." : " You see your own sign-ins."}</p>
      {data?.legacy_keys > 0 && (
        <div className="pad"><div className="item" style={{ background: "var(--amber-bg, #FEF3C7)", borderRadius: 8 }}>
          <div className="grow small"><b>{data.legacy_keys} old extension key{data.legacy_keys > 1 ? "s" : ""} still on.</b> Old keys never expire and only work read-only{data.legacy_until ? ` until ${fmtDateTime(data.legacy_until)}` : ""}. Turn them off once everyone uses the new extension.</div>
          <button className="btn sm danger" onClick={() => confirm("Turn off every old extension key now?") && act("/extension/legacy-keys/revoke-all", "Old keys turned off")}>Turn off old keys</button>
        </div></div>
      )}
      {isAdmin && (
        <div className="pad grid g3" style={{ alignItems: "end" }}>
          <div className="field"><label htmlFor="xh">Sign-in lasts (hours, 1 to 12)</label><input id="xh" type="number" min={1} max={12} value={lim.ext_session_hours} onChange={(e) => setLim({ ...lim, ext_session_hours: e.target.value })} /></div>
          <div className="field"><label htmlFor="xi">Sign out after idle (minutes, 5 to 120)</label><input id="xi" type="number" min={5} max={120} value={lim.ext_idle_minutes} onChange={(e) => setLim({ ...lim, ext_idle_minutes: e.target.value })} /></div>
          <button className="btn" onClick={saveLimits}>Save limits</button>
        </div>
      )}
      <div className="scroll">
        <table>
          <thead><tr><th>Person</th><th>Signed in</th><th>Last used</th><th>Ends</th><th>Device</th><th></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><b>{r.user}</b></td>
                <td className="small">{fmtDateTime(r.created_at)}</td>
                <td className="small">{r.last_used_at ? fmtDateTime(r.last_used_at) : "Not used yet"}</td>
                <td className="small">{fmtDateTime(r.expires_at)}</td>
                <td className="small muted" title={r.device}>{(r.device || "Unknown").slice(0, 40)}{r.ip ? " · " + r.ip : ""}</td>
                <td>{r.active ? <button className="btn sm danger" onClick={() => confirm(`End this sign-in of ${r.user}? The extension asks them to sign in again.`) && act(`/extension/sessions/${r.id}/revoke`, "Sign-in ended")}>End</button>
                  : <span className="chip gray">Ended</span>}</td>
              </tr>
            ))}
            {data && !rows.length && <tr><td colSpan={6} className="empty">No extension sign-ins yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}
