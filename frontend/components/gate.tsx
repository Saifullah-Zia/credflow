"use client";
import QRCode from "qrcode";
import { useState } from "react";
import { api } from "@/lib/api";
import { User } from "@/lib/app-context";

/** Shown instead of the app until the person has their own password and, when the admin requires it, two-factor sign-in. */
export function AccountGate({ user, setUser, logout }: { user: User; setUser: (u: User) => void; logout: () => void }) {
  const [pw, setPw] = useState({ current: "", new: "", again: "" });
  const [mfa, setMfa] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const needPw = user.must_change_password;

  async function changePw() {
    if (pw.new !== pw.again) return setErr("The two new passwords are not the same");
    setBusy(true); setErr("");
    try {
      await api("/auth/password", { body: { current: pw.current, new: pw.new } });
      setUser(await api<User>("/auth/me"));
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  async function startMfa() {
    setErr("");
    try {
      const r = await api("/auth/mfa/setup", { method: "POST" });
      setMfa({ secret: r.secret, qr: await QRCode.toDataURL(r.otpauth_uri, { width: 180, margin: 1 }) });
    } catch (e: any) { setErr(e.message); }
  }
  async function enableMfa() {
    setBusy(true); setErr("");
    try { setUser(await api<User>("/auth/mfa/enable", { body: { code } })); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="login">
      <div className="card" style={{ maxWidth: 460 }}>
        {needPw ? (
          <>
            <h2>Choose your own password</h2>
            <p className="small muted">You signed in with a temporary or default password. Pick a new one that only you know before you continue.</p>
            <div className="field"><label htmlFor="g1">Current password</label><input id="g1" type="password" autoComplete="current-password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></div>
            <div className="field"><label htmlFor="g2">New password (10 or more characters)</label><input id="g2" type="password" autoComplete="new-password" value={pw.new} onChange={(e) => setPw({ ...pw, new: e.target.value })} /></div>
            <div className="field"><label htmlFor="g3">New password again</label><input id="g3" type="password" autoComplete="new-password" value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })}
              onKeyDown={(e) => e.key === "Enter" && changePw()} /></div>
            {err && <p className="error">{err}</p>}
            <button className="btn primary" disabled={busy || !pw.current || pw.new.length < 10 || !pw.again} onClick={changePw}>Save password</button>
          </>
        ) : (
          <>
            <h2>Set up two-factor sign-in</h2>
            <p className="small muted">Your admin requires a code from an authenticator app at every sign-in. It takes about a minute.</p>
            {!mfa ? <button className="btn primary" onClick={startMfa}>Start</button> : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <img src={mfa.qr} alt="QR code for your authenticator app" width={180} height={180} style={{ border: "1px solid var(--line)", borderRadius: 8 }} />
                <div className="small">1. Scan it with Google Authenticator, Microsoft Authenticator or 1Password. Or type this key: <code>{mfa.secret}</code></div>
                <div className="field"><label htmlFor="g4">2. Enter the 6 digit code it shows</label><input id="g4" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === "Enter" && enableMfa()} /></div>
                <button className="btn primary" disabled={busy || code.length < 6} onClick={enableMfa}>Turn on</button>
              </div>
            )}
            {err && <p className="error">{err}</p>}
          </>
        )}
        <button className="btn sm" style={{ marginTop: 14 }} onClick={logout}>Log out</button>
      </div>
    </div>
  );
}
