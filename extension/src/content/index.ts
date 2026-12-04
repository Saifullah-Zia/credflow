/**
 * Content script. The side panel injects it into the active tab only on a portal the employee allowed.
 * It listens to nothing from the web page: the panel calls window.__credflow through chrome.scripting, which only
 * this extension can do. It never clicks buttons, submits forms, signs or attaches files.
 */
import { clearPaint, fillElements, paint, providerOnPage, undoEntries, type FillOutcome } from "../engine/fill";
import { scanDocument, shownElement, type ScanResult } from "../engine/scan";
import type { FillItem } from "../shared/types";

type Api = {
  version: number;
  scan: () => { url: string; path: string; title: string; step: string; fields: ScanResult["fields"]; providerOnPage: string | null };
  fill: (items: FillItem[], provider: { id: number; name: string }, trust: Record<string, string>, force: boolean) =>
    Promise<{ conflict?: string; results: { uid: string; ok: boolean; reason: string; noUndo?: boolean }[] }>;
  undo: () => number;
  canUndo: () => boolean;
  mark: (list: { uid: string; color: string; style: "solid" | "dashed"; title: string }[]) => number;
  clear: () => number;
  focus: (uid: string) => boolean;
  stop?: () => void;
};

/** Raise when the API changes, so a tab that still runs an older copy gets the new one on the next scan. */
const VERSION = 2;

declare global { interface Window { __credflow?: Api } }

if (!window.__credflow || window.__credflow.version < VERSION) {
  window.__credflow?.stop?.();
  let last: ScanResult | null = null;
  const undoStack: FillOutcome["undo"][] = [];
  let lastSignature = "";
  let timer: number | undefined;

  const signature = () => {
    const r = scanDocument(document);
    return r.fields.map((f) => `${f.name}|${f.id}|${f.label}`).join(";") + "#" + r.step;
  };

  // Multi-step and dynamic forms: tell the panel when the set of visible fields changes (debounced, cheap check first).
  const observer = new MutationObserver(() => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      const sig = signature();
      if (sig !== lastSignature) {
        lastSignature = sig;
        chrome.runtime.sendMessage({ type: "credflow:form-changed", url: location.href }).catch(() => undefined);
      }
    }, 700);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "style", "class", "disabled", "aria-hidden"] });

  window.__credflow = {
    version: VERSION,
    stop: () => { observer.disconnect(); window.clearTimeout(timer); },
    scan() {
      last = scanDocument(document);
      lastSignature = last.fields.map((f) => `${f.name}|${f.id}|${f.label}`).join(";") + "#" + last.step;
      return { url: location.href, path: location.pathname, title: last.title, step: last.step, fields: last.fields, providerOnPage: providerOnPage(document) };
    },
    async fill(items, provider, trust, force) {
      if (!last) return { results: items.map((i) => ({ uid: i.uid, ok: false, reason: "Scan the form first" })) };
      const other = providerOnPage(document);
      if (other && other !== String(provider.id) && !force) return { conflict: other, results: [] };
      const out = await fillElements(last.elements, items, provider, trust);
      if (out.undo.length) undoStack.push(out.undo);
      return { results: out.results };
    },
    undo() {
      const batch = undoStack.pop();
      return batch ? undoEntries(batch) : 0;
    },
    canUndo: () => undoStack.length > 0,
    mark(list) {
      let n = 0;
      for (const m of list) {
        const el = last?.elements.get(m.uid)?.[0];
        if (el && el.isConnected) { paint(shownElement(el), m.color, m.style, m.title); n++; }
      }
      return n;
    },
    clear: () => clearPaint(document),
    focus(uid) {
      const found = last?.elements.get(uid)?.[0];
      if (!found || !found.isConnected) return false;
      const el = shownElement(found);
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.focus({ preventScroll: true });
      return true;
    },
  };
}
