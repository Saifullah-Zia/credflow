import type { ProviderRow, Session } from "./types";

/**
 * The sign-in lives in chrome.storage.session: kept in memory only, survives the service worker sleeping, and is
 * wiped when Chrome closes. Content scripts cannot read it (access level stays TRUSTED_CONTEXTS).
 * Provider values are never stored: they stay in the side panel's memory and are dropped on lock or provider change.
 */
const KEY = "credflow.session";

export async function getSession(): Promise<Session | null> {
  const r = await chrome.storage.session.get(KEY);
  const s = r[KEY] as Session | undefined;
  if (!s) return null;
  if (Date.parse(s.expiresAt) <= Date.now()) {
    await clearSession();
    return null;
  }
  return s;
}

export async function setSession(s: Session): Promise<void> {
  await chrome.storage.session.set({ [KEY]: s });
}

export async function clearSession(): Promise<void> {
  await chrome.storage.session.remove([KEY, RECENT]);
}

/**
 * The chosen provider and the last few used, so closing and reopening the panel keeps your place.
 * Names and NPIs only (no profile values), in memory only, cleared on lock, sign-out and when Chrome closes.
 */
const RECENT = "credflow.recent";
export type Recent = { current: ProviderRow | null; state: string; list: ProviderRow[] };

export async function getRecent(): Promise<Recent> {
  const r = (await chrome.storage.session.get(RECENT))[RECENT] as Recent | undefined;
  return r || { current: null, state: "", list: [] };
}

export async function setRecent(current: ProviderRow | null, state = ""): Promise<void> {
  const old = await getRecent();
  const list = current ? [current, ...old.list.filter((p) => p.id !== current.id)].slice(0, 5) : old.list;
  await chrome.storage.session.set({ [RECENT]: { current, state, list } });
}

export function onSessionChange(fn: (s: Session | null) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "session" && KEY in changes) fn((changes[KEY].newValue as Session) || null);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

/** Non-sensitive preferences only (backend address in development builds, last state filter). */
export type Prefs = { apiUrl?: string; autoRescan?: boolean; guideHidden?: boolean };
export async function getPrefs(): Promise<Prefs> {
  return ((await chrome.storage.local.get("credflow.prefs"))["credflow.prefs"] as object) || {};
}

export async function setPrefs(p: Prefs): Promise<void> {
  await chrome.storage.local.set({ "credflow.prefs": { ...(await getPrefs()), ...p } });
}
