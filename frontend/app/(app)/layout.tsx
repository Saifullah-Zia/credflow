"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { AppContext, Meta, User } from "@/lib/app-context";
import { Loading } from "@/lib/ui";
import { AccountGate } from "@/components/gate";

const NAV: [string, string][] = [
  ["dashboard", "Dashboard"], ["tasks", "My tasks"], ["providers", "Providers"], ["groups", "Groups & practices"], ["enrollments", "Payer enrollments"], ["playbooks", "Payer playbooks"],
  ["documents", "Document vault"], ["expirables", "Expirables"], ["followups", "Follow-ups"], ["inbox", "Inbox"], ["portals", "Portals & autofill"], ["assistant", "Assistant"], ["costs", "AI cost & usage"],
  ["settings", "Settings & security"],
];

export default function AppShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [user, setUser] = useState<User | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [fatal, setFatal] = useState("");
  const [crumbs, setCrumbs] = useState<React.ReactNode>(null);
  const [menu, setMenu] = useState(false);
  const [toastMsg, setToastMsg] = useState<{ m: string; err: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reloadMeta = useCallback(async () => {
    try {
      setMeta(await api<Meta>("/meta"));
    } catch (e: any) {
      if (e.status !== 401) setFatal(e.message);
    }
  }, []);

  useEffect(() => {
    api<User>("/auth/me")
      .then((u) => { setUser(u); return reloadMeta(); })
      .catch((e) => { if (e.status === 401) router.replace("/login"); else setFatal(e.message); });
  }, [router, reloadMeta]);

  useEffect(() => {
    setMenu(false);
    if (user) reloadMeta();
  }, [path]); // eslint-disable-line react-hooks/exhaustive-deps

  const toast = useCallback((m: string, err = false) => {
    setToastMsg({ m, err });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToastMsg(null), err ? 5000 : 2800);
  }, []);

  async function logout() {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
  }

  if (fatal)
    return (
      <div className="login"><div className="card">
        <h2>Cannot reach the server</h2>
        <p className="error">{fatal}</p>
        <p className="small muted">Start the backend (see README.md), then reload this page.</p>
        <button className="btn primary" onClick={() => location.reload()}>Reload</button>
      </div></div>
    );
  if (!user || !meta) return <Loading text="Loading CredFlow AI…" />;
  if (user.must_change_password || (user.mfa_required && !user.mfa_enabled)) return <AccountGate user={user} setUser={setUser} logout={logout} />;

  const sec = path.split("/")[1];
  const fu = meta.pending_followups;
  const title = NAV.find(([k]) => k === sec)?.[1] || "";

  return (
    <AppContext.Provider value={{ user, meta, reloadMeta, setUser, toast, setCrumbs }}>
      <div className="app">
        <nav className={"sidebar" + (menu ? " open" : "")} aria-label="Main">
          <div className="logo">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#5EEAD4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></svg>
            CredFlow AI
          </div>
          {NAV.map(([k, l]) => (
            <Link key={k} href={"/" + k} className={sec === k ? "on" : ""}>
              {l}{k === "followups" && fu > 0 && <span className="count">{fu}</span>}{k === "tasks" && meta.my_tasks > 0 && <span className="count">{meta.my_tasks}</span>}
            </Link>
          ))}
          <div className="navfoot">
            AI: <b>{meta.ai_live ? meta.model_name : "Demo mode (no key)"}</b><br />
            Encryption: <b>On</b> · MFA: <b>{user.mfa_enabled ? "On" : "Off"}</b><br />
            Human approval: <b>Required</b>
          </div>
        </nav>
        <div className="shell">
          <div className="topbar">
            <button className="btn sm menuBtn" onClick={() => setMenu(!menu)} aria-label="Open menu">☰</button>
            <div className="crumbs">{crumbs || title}</div>
            <Link className="btn sm" href="/followups">Approvals{fu > 0 && <span className="count">{fu}</span>}</Link>
            <div className="avatar" title={user.name}>{user.name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase()}</div>
            <button className="btn sm" onClick={logout}>Log out</button>
          </div>
          {!meta.ai_live && (
            <div className="banner amber">
              <b>Demo AI mode.</b> No Claude API key is set, so AI steps use simple built-in stand-ins and cost nothing.
              Add <code>ANTHROPIC_API_KEY</code> to <code>backend/.env</code> and restart the backend to turn on Claude.
            </div>
          )}
          {user.role === "viewer" && (
            <div className="banner amber"><b>View only.</b> Your account can look at everything but cannot change anything. Ask an admin if you need to make changes.</div>
          )}
          <main>{children}</main>
        </div>
      </div>
      <div id="toast" className={(toastMsg ? "show" : "") + (toastMsg?.err ? " err" : "")} role="status" aria-live="polite">{toastMsg?.m}</div>
    </AppContext.Provider>
  );
}
