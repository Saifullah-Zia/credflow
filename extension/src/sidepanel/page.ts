import type { FillItem, FillResult, ScannedField } from "../shared/types";

export type Target = { tabId: number; url: string; title: string; origin: string; host: string };
export type FrameScan = { frameId: number; url: string; path: string; title: string; step: string; fields: ScannedField[]; providerOnPage: string | null };

/** The web page the panel works on: the active tab, or (when the panel is open as a tab itself) the last web page used. */
export async function findTarget(): Promise<Target | null> {
  const isWeb = (t: chrome.tabs.Tab) => !!t.url && /^https?:/.test(t.url) && t.id !== undefined;
  let [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || !isWeb(tab)) {
    const all = (await chrome.tabs.query({})).filter(isWeb).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
    tab = all[0];
  }
  if (!tab || !isWeb(tab)) return null;
  const u = new URL(tab.url!);
  return { tabId: tab.id!, url: tab.url!, title: tab.title || "", origin: u.origin, host: u.host };
}

export async function hasAccess(origin: string): Promise<boolean> {
  return chrome.permissions.contains({ origins: [`${origin}/*`] });
}

/** Ask Chrome for this one site (must be called from a click). */
export async function requestAccess(origin: string): Promise<boolean> {
  return chrome.permissions.request({ origins: [`${origin}/*`] });
}

async function inject(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["content.js"] });
}

export async function scanPage(tabId: number): Promise<FrameScan[]> {
  await inject(tabId);
  const res = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => window.__credflow?.scan() ?? null });
  return res.filter((r) => r.result).map((r) => ({ frameId: r.frameId, ...(r.result as Omit<FrameScan, "frameId">) }));
}

export async function fillFrame(tabId: number, frameId: number, items: FillItem[], provider: { id: number; name: string },
  trust: Record<string, string>, force: boolean): Promise<{ conflict?: string; results: FillResult[] }> {
  const [r] = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    func: (i: FillItem[], p: { id: number; name: string }, t: Record<string, string>, f: boolean) => window.__credflow!.fill(i, p, t, f),
    args: [items, provider, trust, force],
  });
  return (r?.result as { conflict?: string; results: FillResult[] }) || { results: [] };
}

export async function undoPage(tabId: number): Promise<number> {
  const res = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => window.__credflow?.undo() ?? 0 });
  return res.reduce((n, r) => n + ((r.result as number) || 0), 0);
}

export async function markPage(tabId: number, frameId: number, list: { uid: string; color: string; style: "solid" | "dashed"; title: string }[]): Promise<number> {
  const [r] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, func: (l: typeof list) => window.__credflow?.mark(l) ?? 0, args: [list] });
  return (r?.result as number) || 0;
}

export async function clearPage(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => window.__credflow?.clear() ?? 0 }).catch(() => undefined);
}

export async function focusField(tabId: number, frameId: number, uid: string): Promise<void> {
  await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, func: (u: string) => window.__credflow?.focus(u) ?? false, args: [uid] });
}
