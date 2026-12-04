import { API_URL_EDITABLE, DEFAULT_API_URL } from "./config";
import { clearSession, getPrefs, getSession, setSession } from "./session";
import type { ExtUser, PortalMatch, ProviderField, ProviderRow, Session } from "./types";

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function apiBase(): Promise<string> {
  if (API_URL_EDITABLE) {
    const p = await getPrefs();
    if (p.apiUrl) return p.apiUrl.replace(/\/+$/, "");
  }
  return DEFAULT_API_URL;
}

type Opts = { method?: string; body?: unknown; auth?: boolean; fetchImpl?: typeof fetch };

/** Calls the CredFlow backend. A 401 ends the extension sign-in (expired, idle or revoked on the server). */
export async function call<T>(path: string, opts: Opts = {}): Promise<T> {
  const session = opts.auth === false ? null : await getSession();
  if (opts.auth !== false && !session) throw new ApiError("Sign in to CredFlow.", 401);
  const base = session?.apiUrl || (await apiBase());
  const headers: Record<string, string> = { Accept: "application/json" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (session) headers.Authorization = `Bearer ${session.token}`;
  let res: Response;
  try {
    res = await (opts.fetchImpl || fetch)(base + "/api" + path, {
      method: opts.method || (opts.body !== undefined ? "POST" : "GET"),
      headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: "omit", cache: "no-store", redirect: "error",
    });
  } catch {
    throw new ApiError("CredFlow cannot be reached. Check your connection.", 0);
  }
  const data = (res.headers.get("content-type") || "").includes("application/json") ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    const d = data?.detail;
    const msg = typeof d === "string" ? d : Array.isArray(d) ? d.map((x: { msg: string }) => x.msg).join("; ") : `CredFlow error ${res.status}`;
    if (res.status === 401 && session) await clearSession();
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

export async function signIn(email: string, password: string, code: string): Promise<{ mfaRequired: boolean; session?: Session }> {
  const base = await apiBase();
  const r = await call<{ mfa_required: boolean; token?: string; expires_at?: string; idle_minutes?: number; user?: ExtUser }>(
    "/ext/auth/login", { auth: false, body: { email, password, code, device: navigator.userAgent.slice(0, 180) } });
  if (r.mfa_required) return { mfaRequired: true };
  const s: Session = { token: r.token!, expiresAt: r.expires_at!, idleMinutes: r.idle_minutes!, user: r.user!, apiUrl: base };
  await setSession(s);
  return { mfaRequired: false, session: s };
}

export async function signOut(): Promise<void> {
  try { await call("/ext/auth/logout", { method: "POST" }); } catch { /* already signed out */ }
  await clearSession();
}

export const api = {
  me: () => call<{ user: ExtUser; expires_at: string; idle_minutes: number }>("/ext/auth/me"),
  providers: (f: { q?: string; state?: string; specialty?: string; group?: string; status?: string }) =>
    call<ProviderRow[]>("/ext/providers?" + new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][])),
  fields: (pid: number, state = "") =>
    call<{ provider: { id: number; name: string; npi: string; state: string }; fields: ProviderField[]; filled_count: number; missing_count: number;
      enrollments: { id: number; payer: string; state: string; stage: string }[] }>(`/ext/providers/${pid}/fields${state ? "?state=" + encodeURIComponent(state) : ""}`),
  reveal: (pid: number, field: string, state = "") => call<{ key: string; value: string }>(`/ext/providers/${pid}/reveal`, { body: { field, confirm: true, state } }),
  matchPortal: (url: string) => call<PortalMatch>("/ext/portals/match?url=" + encodeURIComponent(url)),
  saveMapping: (m: { portal_id: number; page: string; field_id: string; field_label: string; profile_field: string }) => call<{ id: number; status: string }>("/ext/mappings", { body: m }),
  mappingResult: (id: number, ok: boolean, label: string) => call(`/ext/mappings/${id}/result`, { body: { ok, label } }),
  activity: (a: { event: string; provider_id?: number; portal_id?: number; host?: string; filled?: number; skipped?: number; missing?: number; fields?: string[] }) =>
    call("/ext/activity", { body: a }).catch(() => undefined),
};
