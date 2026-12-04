"use client";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { api } from "@/lib/api";

export default function Login() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [mfaToken, setMfaToken] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (!mfaToken) {
        const r = await api("/auth/login", { body: { email, password } });
        if (r.mfa_required) { setMfaToken(r.mfa_token); setBusy(false); return; }
      } else {
        await api("/auth/mfa", { body: { mfa_token: mfaToken, code } });
      }
      router.replace("/dashboard");
    } catch (err: any) {
      setError(err.message);
      if (err.message.includes("expired")) setMfaToken("");
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <form className="card" onSubmit={submit}>
        <div style={{ display: "flex", gap: 10, alignItems: "center", fontWeight: 700, fontSize: 20 }}>
          <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#0F766E" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></svg>
          CredFlow AI
        </div>
        {!mfaToken ? (
          <>
            <div><h2>Sign in</h2><p className="sub">Credentialing automation workspace</p></div>
            <div className="field"><label htmlFor="le">Work email</label><input id="le" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></div>
            <div className="field"><label htmlFor="lp">Password</label><input id="lp" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></div>
          </>
        ) : (
          <>
            <div><h2>Two-factor verification</h2><p className="sub">Enter the 6-digit code from your authenticator app.</p></div>
            <div className="field"><label htmlFor="lc">Code</label><input id="lc" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" autoFocus required /></div>
          </>
        )}
        {error && <div className="error">{error}</div>}
        <button className="btn primary" disabled={busy} style={{ justifyContent: "center" }}>{busy ? "Checking…" : mfaToken ? "Verify & sign in" : "Continue"}</button>
        {mfaToken && <button type="button" className="btn" style={{ justifyContent: "center" }} onClick={() => { setMfaToken(""); setCode(""); setError(""); }}>Back</button>}
      </form>
    </div>
  );
}
