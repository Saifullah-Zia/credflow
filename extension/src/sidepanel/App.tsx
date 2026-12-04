import { useEffect, useState, type FormEvent } from "react";
import { apiBase, signIn } from "../shared/api";
import { BUILD_MODE } from "../shared/config";
import { getSession, onSessionChange } from "../shared/session";
import type { Session } from "../shared/types";
import { Main } from "./Main";

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [ended, setEnded] = useState("");
  useEffect(() => {
    getSession().then(setSession);
    return onSessionChange((s) => {
      setSession((old) => { if (old && !s) setEnded("You were signed out. Sign in again to continue."); return s; });
    });
  }, []);
  if (session === undefined) return <div className="center muted">Loading…</div>;
  if (!session) return <Login notice={ended} />;
  return <Main session={session} />;
}

function Login({ notice }: { notice: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needCode, setNeedCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [server, setServer] = useState("");
  useEffect(() => { apiBase().then(setServer); }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setErr("");
    try {
      const r = await signIn(email.trim(), password, code);
      if (r.mfaRequired) setNeedCode(true);
      else setPassword("");
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }

  return (
    <div>
      <div className="top"><div className="logo"><img src="icons/icon32.png" alt="" /> CredFlow</div></div>
      <form className="wrap" onSubmit={submit} aria-label="Sign in">
        <div className="card">
          <h3>Sign in with your CredFlow account</h3>
          {notice && <div className="banner amber" role="status">{notice}</div>}
          <label className="f" htmlFor="em">Email</label>
          <input id="em" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required disabled={needCode} />
          <label className="f" htmlFor="pw">Password</label>
          <input id="pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required disabled={needCode} />
          {needCode && <>
            <label className="f" htmlFor="code">Code from your authenticator app</label>
            <input id="code" inputMode="numeric" autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} required />
          </>}
          {err && <p className="err small" role="alert">{err}</p>}
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn primary" disabled={busy}>{busy ? "Signing in…" : needCode ? "Verify code" : "Sign in"}</button>
            {needCode && <button type="button" className="btn" onClick={() => { setNeedCode(false); setCode(""); }}>Back</button>}
          </div>
        </div>
        <p className="small muted">The sign-in ends after a set time, when you are idle, when you lock the computer and when Chrome closes. Provider data is never saved in the browser.
          {BUILD_MODE !== "production" && <><br />Server ({BUILD_MODE} build): {server}</>}</p>
      </form>
    </div>
  );
}
