/**
 * Background service worker. Chrome may stop it at any time: nothing here keeps state in variables.
 * The sign-in sits in chrome.storage.session (memory only). This worker ends it when:
 *   - the computer is locked, or idle longer than the admin's idle limit
 *   - the session's end time passes (an alarm, which survives the worker sleeping)
 *   - the side panel asks (Lock / Sign out)
 * The server enforces the same limits, so a copied token stops working on its own too.
 */
import { signOut } from "../shared/api";
import { getSession, onSessionChange } from "../shared/session";
import type { Session } from "../shared/types";

const ALARM = "credflow-session-end";

async function arm(s: Session | null): Promise<void> {
  await chrome.alarms.clear(ALARM);
  if (!s) return;
  chrome.alarms.create(ALARM, { when: Math.max(Date.now() + 1000, Date.parse(s.expiresAt)) });
  chrome.idle.setDetectionInterval(Math.max(60, Math.min(4 * 3600, s.idleMinutes * 60)));
}

async function lock(reason: string): Promise<void> {
  if (await getSession()) {
    await signOut();
    console.info("CredFlow: signed out,", reason);
  }
}

// One click on the toolbar icon (or Alt+Shift+C) opens the panel.
const openOnClick = () => chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined);
chrome.runtime.onInstalled.addListener(openOnClick);
chrome.runtime.onStartup.addListener(openOnClick);
void openOnClick();

chrome.alarms.onAlarm.addListener((a) => { if (a.name === ALARM) void lock("session time ended"); });

chrome.idle.onStateChanged.addListener((state) => { if (state === "locked" || state === "idle") void lock(`computer ${state}`); });

onSessionChange((s) => void arm(s));
void getSession().then(arm);

// Only this extension's own pages may ask for a lock. Web pages and content scripts cannot.
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // content scripts report the web page's URL here, so only the extension's own pages (the panel) pass
  const own = sender.id === chrome.runtime.id && (sender.url || "").startsWith(`chrome-extension://${chrome.runtime.id}/`);
  if (!own || typeof msg !== "object" || msg === null) return false;
  if (msg.type === "credflow:lock") {
    void lock("locked by the user").then(() => reply({ ok: true }));
    return true;
  }
  return false;
});
