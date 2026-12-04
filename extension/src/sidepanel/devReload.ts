/**
 * Development builds only: when a new build lands in dist-dev, reload so you never have to press Reload in
 * chrome://extensions. If the service worker or manifest changed, the whole extension restarts (Chrome closes
 * the panel; click the CredFlow icon to open it again). Otherwise only the panel reloads and keeps your sign-in
 * and provider.
 */
type Stamp = { id: number; worker: string };

async function read(): Promise<Stamp | null> {
  try {
    const r = await fetch(chrome.runtime.getURL("build-id.json") + "?t=" + Date.now(), { cache: "no-store" });
    return r.ok ? ((await r.json()) as Stamp) : null;
  } catch { return null; }
}

export function watchForNewBuilds(): void {
  let first: Stamp | null = null;
  let pending = 0;
  const tick = async () => {
    const now = await read();
    if (!now) return;
    if (!first) { first = now; return; }
    if (now.id === first.id) return;
    // a build writes in two parts: wait until it settles
    window.clearTimeout(pending);
    pending = window.setTimeout(async () => {
      const settled = await read();
      if (!settled || !first) return;
      if (settled.worker !== first.worker) chrome.runtime.reload();
      else location.reload();
    }, 1200);
  };
  void tick();
  window.setInterval(tick, 1500);
}
