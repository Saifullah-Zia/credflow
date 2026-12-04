/** Text helpers. Page text is untrusted: it is only read as plain text, shortened, and never run or rendered as HTML. */

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "SELECT", "OPTION", "TEXTAREA", "INPUT", "BUTTON", "SVG"]);
const IS_JSDOM = typeof navigator !== "undefined" && /jsdom/i.test(navigator.userAgent);

export function normalize(s: string): string {
  return (s || "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/#/g, " number ")
    .replace(/&/g, " and ")
    .toLowerCase()
    .replace(/[^a-z0-9' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function clip(s: string, n = 200): string {
  // eslint-disable-next-line no-control-regex
  const t = (s || "").replace(/[\u0000-\u001f\u007f​-‏‪-‮]/g, " ").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
}

function hiddenByStyle(el: Element): boolean {
  const view = el.ownerDocument?.defaultView;
  if (!view) return false;
  const cs = view.getComputedStyle(el);
  return cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse" || cs.opacity === "0";
}

/** True when a person can see the element. Hidden, transparent, zero-size and off-screen controls are ignored. */
export function isVisible(el: Element): boolean {
  if ((el as HTMLInputElement).type === "hidden") return false;
  for (let n: Element | null = el; n; n = n.parentElement || ((n.getRootNode() as ShadowRoot).host ?? null)) {
    if (n.hasAttribute("hidden") || n.getAttribute("aria-hidden") === "true" || n.hasAttribute("inert")) return false;
    if (hiddenByStyle(n)) return false;
    if (n === n.ownerDocument?.documentElement) break;
  }
  if (IS_JSDOM) return true; // no layout engine in unit tests
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const doc = el.ownerDocument;
  const w = doc.documentElement.scrollWidth, h = doc.documentElement.scrollHeight;
  if (r.right + (doc.defaultView?.scrollX || 0) < 0 || r.bottom + (doc.defaultView?.scrollY || 0) < 0) return false;
  if (r.left + (doc.defaultView?.scrollX || 0) > w + 50 || r.top + (doc.defaultView?.scrollY || 0) > h + 50) return false;
  return true;
}

/** The text a person can see inside a node (hidden parts and form controls left out). */
export function visibleText(node: Node | null, max = 300): string {
  if (!node) return "";
  const out: string[] = [];
  let len = 0;
  const walk = (n: Node) => {
    if (len > max) return;
    if (n.nodeType === 3) {
      const t = n.textContent || "";
      out.push(t);
      len += t.length;
      return;
    }
    if (n.nodeType !== 1) return;
    const el = n as Element;
    if (SKIP_TAGS.has(el.tagName.toUpperCase())) return;
    if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true" || hiddenByStyle(el)) return;
    el.childNodes.forEach(walk);
  };
  walk(node);
  return clip(out.join(" "), max);
}
