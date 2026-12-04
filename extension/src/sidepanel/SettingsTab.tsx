import { useEffect, useState } from "react";
import { apiBase } from "../shared/api";
import { API_URL_EDITABLE, APP_URL, BUILD_MODE } from "../shared/config";
import { getPrefs, setPrefs } from "../shared/session";
import type { Session } from "../shared/types";

export function SettingsTab({ session, onSignOut }: { session: Session; onSignOut: () => void }) {
  const [api, setApi] = useState("");
  const [auto, setAuto] = useState(true);
  const [saved, setSaved] = useState("");
  useEffect(() => { apiBase().then(setApi); getPrefs().then((p) => setAuto(p.autoRescan !== false)); }, []);
  const u = session.user;
  return (
    <>
      <section className="card">
        <h3>Your sign-in</h3>
        <div className="small">{u.name} ({u.email})<br />Role: {u.role_label}{u.restricted ? " · assigned providers only" : ""}</div>
        <div className="small muted" style={{ marginTop: 6 }}>Ends at {new Date(session.expiresAt).toLocaleString()}, or after {session.idleMinutes} minutes without use,
          when the computer locks, or when Chrome closes.</div>
        <div className="row" style={{ marginTop: 8 }}><button className="btn danger" onClick={onSignOut}>Sign out</button>
          <a className="btn" href={`${APP_URL}/settings`} target="_blank" rel="noreferrer">Manage sign-ins in CredFlow</a></div>
      </section>
      <section className="card">
        <h3>Autofill</h3>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" style={{ width: 16, height: 16 }} checked={auto}
          onChange={(e) => { setAuto(e.target.checked); void setPrefs({ autoRescan: e.target.checked }); }} /> Scan again on its own when a multi-step form shows new fields</label>
      </section>
      <section className="card">
        <h3>Connection</h3>
        <div className="small">Build: {BUILD_MODE}<br />Server: {session.apiUrl}</div>
        {API_URL_EDITABLE ? (
          <>
            <label className="f" htmlFor="api">Backend address (development builds only, used at next sign-in)</label>
            <div className="row"><input id="api" value={api} onChange={(e) => setApi(e.target.value)} />
              <button className="btn" onClick={async () => {
                try { const u = new URL(api); await setPrefs({ apiUrl: u.origin }); setSaved("Saved"); } catch { setSaved("Not a valid address"); }
              }}>Save</button></div>
            {saved && <div className="small muted">{saved}</div>}
          </>
        ) : <p className="small muted">The production build always uses its HTTPS server. It cannot be changed here.</p>}
      </section>
    </>
  );
}
