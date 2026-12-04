import type { ScannedField } from "../shared/types";
import { clip, isVisible, normalize, visibleText } from "./text";

/** A form control: input, select, textarea, or a custom drop-down a portal drew itself (role=combobox). */
export type Control = HTMLElement;
export type ScanResult = { fields: ScannedField[]; elements: Map<string, Control[]>; step: string; title: string };

const SKIP_TYPES = new Set(["hidden", "submit", "button", "reset", "image"]);
/** Never filled and never sent anywhere. Matched on label, name, id and autocomplete. */
export const SENSITIVE_RE = new RegExp(
  "\\b(ssn|social security|soc sec|date of birth|birth ?date|birthday|dob|password|passcode|pin|captcha|security (code|question|answer)|" +
  "one time|otp|verification code|mfa|2fa|two factor|authenticator|bank|routing|account (number|no)|acct|card number|credit card|cvv|cvc|" +
  "signature|e ?sign|attest|i (agree|certify|attest|acknowledge)|maiden)\\b");
const SENSITIVE_AC = /^(current-password|new-password|one-time-code|bday.*|cc-.*|transaction-.*)$/;

const NATIVE = "input, select, textarea";
const COMBO = '[role=combobox], [aria-haspopup=listbox]';
/** Custom drop-down libraries that hide the real <select> and draw their own box next to it. */
const WIDGET = ".select2-container, .select2, .chosen-container, .k-dropdown, .k-dropdownlist, .k-picker, .k-combobox, .bootstrap-select, " +
  ".ui-selectmenu-button, .selectize-control, .choices, [role=combobox], [aria-haspopup=listbox]";
export const PLACEHOLDER_RE = /^(|-+.*|select.*|choose.*|please.*|pick.*|none selected|\u200b)$/i;

const str = (el: Element, k: "name" | "value" | "placeholder") => String((el as HTMLInputElement)[k] ?? "") || "";
export const isNative = (el: Element) => el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;
/** A drop-down the page drew itself: open it and click the choice, like a person would. */
export const isCombo = (el: Element) => !isNative(el) || (el instanceof HTMLInputElement && el.getAttribute("role") === "combobox");
const disabledEl = (el: Element) => (el as HTMLInputElement).disabled === true || el.getAttribute("aria-disabled") === "true";

/** The visible box a drop-down library drew for a hidden <select>, if any. */
export function widgetFor(sel: HTMLSelectElement): HTMLElement | null {
  const root = sel.getRootNode() as Document | ShadowRoot;
  const cands: (Element | null | undefined)[] = [sel.nextElementSibling, sel.previousElementSibling, sel.parentElement, sel.parentElement?.nextElementSibling];
  if (sel.id && root.getElementById) cands.push(root.getElementById(`s2id_${sel.id}`), root.getElementById(`${sel.id}_chosen`), root.getElementById(`${sel.id}-button`));
  for (const c of cands) if (c && c !== sel && c.matches(WIDGET) && !c.matches(NATIVE) && isVisible(c)) return c as HTMLElement;
  return null;
}

/** Where a person sees this control: the drawn box for a hidden <select>, otherwise the control itself. */
export function shownElement(el: Control): HTMLElement {
  return el instanceof HTMLSelectElement && !isVisible(el) ? widgetFor(el) || el : el;
}

/** Every form control in the document, including open shadow roots, in page order. */
function controls(root: Document | ShadowRoot): Control[] {
  const out: Control[] = [];
  const visit = (r: Document | ShadowRoot) => {
    r.querySelectorAll(`${NATIVE}, ${COMBO}`).forEach((el) => out.push(el as Control));
    r.querySelectorAll("*").forEach((el) => { if (el.shadowRoot) visit(el.shadowRoot); });
  };
  visit(root);
  return out;
}

function byId(el: Element, id: string): Element | null {
  const root = el.getRootNode() as Document | ShadowRoot;
  return root.getElementById ? root.getElementById(id) : el.ownerDocument.getElementById(id);
}

/** What a person reads as this field's label, in order of reliability. */
export function labelOf(el: Control, own = true): { text: string; source: string } {
  let labels: ArrayLike<Element> | null | undefined = own ? (el as HTMLInputElement).labels : null;
  // <label for="x"> also names a custom drop-down, which the browser does not link on its own
  if (own && !labels && el.id) labels = (el.getRootNode() as Document).querySelectorAll?.(`label[for="${cssEscape(el.id)}"]`);
  if (labels && labels.length) {
    const t = Array.from(labels).map((l) => visibleText(l)).filter(Boolean).join(" ");
    if (t) return { text: t, source: "label" };
  }
  const lb = el.getAttribute("aria-labelledby");
  if (lb) {
    // drop-down libraries often list the box itself here, which would add the chosen value to the label
    const t = lb.split(/\s+/).filter((id) => id && id !== el.id).map((id) => byId(el, id)?.textContent || "").join(" ");
    if (clip(t)) return { text: clip(t), source: "aria" };
  }
  const aria = own ? el.getAttribute("aria-label") : "";
  if (aria && clip(aria)) return { text: clip(aria), source: "aria" };
  // table layout: the cell before, or the row header
  const cell = el.closest("td, th");
  if (cell) {
    let prev = cell.previousElementSibling;
    while (prev && !visibleText(prev)) prev = prev.previousElementSibling;
    if (prev) return { text: visibleText(prev), source: "table" };
  }
  // text just before the field: <span>First name</span><input> or <div>Label</div><div><input></div>
  for (let n: Element | null = own ? el : el.closest("label") || el, depth = 0; n && depth < 3; n = n.parentElement, depth++) {
    let prev = n.previousElementSibling;
    for (let i = 0; prev && i < 3; i++, prev = prev.previousElementSibling) {
      if (prev.matches("input, select, textarea") || prev.querySelector("input, select, textarea")) break;
      const t = visibleText(prev);
      if (t && t.length <= 120) return { text: t, source: "nearby" };
    }
    if (n.parentElement && n.parentElement.querySelectorAll("input, select, textarea").length > 1) break;
  }
  const title = el.getAttribute("title");
  if (title && clip(title)) return { text: clip(title), source: "title" };
  const ph = el.getAttribute("placeholder");
  if (ph && clip(ph)) return { text: clip(ph), source: "placeholder" };
  return { text: "", source: "" };
}

const HEADING = "h1, h2, h3, h4, h5, h6, legend, caption, [role=heading], .section-title, .panel-title, .card-title";

/** The section heading over a field ("Mailing address", "DEA registration"). */
export function sectionOf(el: Element): string {
  const fs = el.closest("fieldset");
  const legend = fs?.querySelector(":scope > legend");
  if (legend && visibleText(legend)) return visibleText(legend, 120);
  for (let n: Element | null = el, depth = 0; n && depth < 8; n = n.parentElement, depth++) {
    let prev = n.previousElementSibling;
    for (let i = 0; prev && i < 12; i++, prev = prev.previousElementSibling) {
      if (prev.matches(HEADING)) return visibleText(prev, 120);
      if (prev.querySelector("input, select, textarea")) continue; // another group of fields: its headings are not ours
      const inner = prev.querySelectorAll(HEADING);
      if (inner.length) return visibleText(inner[inner.length - 1], 120);
    }
    const ownHeading: Element | null | undefined = n.parentElement?.querySelector(`:scope > ${HEADING.split(", ").join(", :scope > ")}`);
    if (ownHeading && ownHeading !== n && !n.contains(ownHeading)) {
      if (ownHeading.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) return visibleText(ownHeading, 120);
    }
  }
  return "";
}

function errorOf(el: Control): string {
  const ids = [el.getAttribute("aria-errormessage"), el.getAttribute("aria-describedby")].filter(Boolean).join(" ");
  const parts: string[] = [];
  if (el.getAttribute("aria-invalid") === "true") {
    ids.split(/\s+/).forEach((id) => { const n = id && byId(el, id); if (n) parts.push(visibleText(n, 120)); });
  }
  const sib = el.parentElement?.querySelector(".error, .invalid-feedback, .field-error, [role=alert]");
  if (sib && sib !== el) parts.push(visibleText(sib, 120));
  return clip(parts.filter(Boolean).join(" "), 160);
}

/** Choices a custom drop-down already has in the page (many only add them when opened: then the list is empty). */
function listedOptions(el: Control): { value: string; text: string }[] {
  const ids = `${el.getAttribute("aria-controls") || ""} ${el.getAttribute("aria-owns") || ""}`.split(/\s+/).filter(Boolean);
  const out: { value: string; text: string }[] = [];
  for (const id of ids) {
    byId(el, id)?.querySelectorAll("[role=option]").forEach((o) => {
      const t = clip(o.textContent || "", 80);
      if (t && out.length < 400) out.push({ value: t, text: t });
    });
  }
  return out;
}

/** The text a drawn box shows, leaving out the choices of a hidden select inside it. */
export function boxText(el: Element): string {
  let t = el.textContent || "";
  el.querySelectorAll("select").forEach((s) => { t = t.replace(s.textContent || "", " "); });
  return clip(t, 400);
}

/** Whether a custom drop-down shows a choice (not its "Select..." prompt). */
export function comboHasValue(el: Element): boolean {
  const input = el instanceof HTMLInputElement ? el : el.querySelector("input:not([type=hidden])");
  if (input) return ((input as HTMLInputElement).value || "").trim() !== "";
  const t = boxText(el);
  return !PLACEHOLDER_RE.test(t) && t !== clip(el.getAttribute("aria-placeholder") || el.getAttribute("placeholder") || "-", 120);
}

function hasValue(el: Control, group: Control[]): boolean {
  if (!isNative(el)) return comboHasValue(el);
  if (el instanceof HTMLInputElement && (el.type === "radio" || el.type === "checkbox")) return group.some((x) => (x as HTMLInputElement).checked);
  if (el instanceof HTMLSelectElement) {
    if (!el.value) return false;
    const opt = el.options[el.selectedIndex];
    return !(el.selectedIndex === 0 && opt && PLACEHOLDER_RE.test(opt.text.trim()));
  }
  return (str(el, "value")).trim() !== "";
}

function sensitiveReason(el: Control, label: string): string {
  if (el instanceof HTMLInputElement && el.type === "password") return "Password field";
  if (el instanceof HTMLInputElement && el.type === "file") return "File upload (attach documents by hand)";
  const ac = (el.getAttribute("autocomplete") || "").toLowerCase().split(/\s+/).pop() || "";
  if (SENSITIVE_AC.test(ac)) return "Protected field";
  const text = normalize(`${label} ${str(el, "name")} ${el.id} ${el.getAttribute("placeholder") || ""}`);
  const m = text.match(SENSITIVE_RE);
  return m ? `Protected field (${m[1]})` : "";
}

export function currentStep(doc: Document): string {
  const s = doc.querySelector('[aria-current="step"], .step.active, .wizard-step.active, .steps .active');
  return s ? visibleText(s, 80) : "";
}

let counter = 0;

const cssEscape = (s: string) => (typeof CSS !== "undefined" && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, "\\$&"));

/** Read the form. Only labels, names and whether a field has a value: the page's own values are never collected. */
export function scanDocument(doc: Document): ScanResult {
  const elements = new Map<string, Control[]>();
  const fields: ScannedField[] = [];
  const seenRadio = new Set<string>();
  const all = controls(doc);
  // hidden <select> boxes that a drop-down library replaced with its own: fill the select, show and check the drawn box
  const backed = new Map<HTMLSelectElement, HTMLElement>();
  for (const el of all) {
    if (el instanceof HTMLSelectElement && !isVisible(el)) { const w = widgetFor(el); if (w) backed.set(el, w); }
  }
  const drawn = [...backed.values()];
  for (const el of all) {
    const isBacked = el instanceof HTMLSelectElement && backed.has(el);
    if (!isBacked && drawn.some((w) => w.contains(el))) continue; // part of a drawn box: its select stands for it
    let type = (el instanceof HTMLInputElement ? el.type : el.tagName.toLowerCase()).toLowerCase();
    if (el instanceof HTMLInputElement && SKIP_TYPES.has(type)) continue;
    if (!isNative(el)) {
      // custom drop-down: a box with an input inside is handled through that input
      if (el.querySelector(NATIVE)) continue;
      if (el.closest(COMBO) !== el && el.parentElement?.closest(COMBO)) continue;
      if (el instanceof HTMLButtonElement && el.getAttribute("aria-haspopup") !== "listbox" && el.getAttribute("role") !== "combobox") continue;
      type = "combobox";
    }
    if (disabledEl(el) || !(isBacked || isVisible(el))) continue;
    let group: Control[] = [el];
    if (el instanceof HTMLInputElement && type === "radio" && el.name) {
      const key = (el.form ? "f" : "d") + el.name;
      if (seenRadio.has(key)) continue;
      seenRadio.add(key);
      const scope: ParentNode = el.form || (el.getRootNode() as Document);
      group = Array.from(scope.querySelectorAll(`input[type=radio][name="${cssEscape(el.name)}"]`)).filter((x) => isVisible(x)) as Control[];
    }
    const comboInput = el instanceof HTMLInputElement && (el.getAttribute("role") === "combobox" || !!el.parentElement?.closest(COMBO));
    const lab = type === "radio" ? groupLabel(el as HTMLInputElement) : labelOf(el);
    const uid = `c${++counter}`;
    elements.set(uid, group);
    const options = el instanceof HTMLSelectElement
      ? Array.from(el.options).slice(0, 400).map((o) => ({ value: o.value, text: clip(o.text, 80) }))
      : type === "radio" ? group.map((r) => ({ value: (r as HTMLInputElement).value, text: clip(labelOf(r).text || (r as HTMLInputElement).value, 80) }))
      : type === "combobox" ? listedOptions(el) : [];
    const required = (el as HTMLInputElement).required === true || el.getAttribute("aria-required") === "true" || /\*\s*$/.test(lab.text);
    const ui = isBacked ? "widget" as const : type === "combobox" || comboInput ? "combobox" as const : undefined;
    fields.push({
      uid, tag: el.tagName.toLowerCase(), type, name: clip(str(el, "name") || el.getAttribute("name") || "", 120), id: clip(el.id || "", 120),
      label: clip(lab.text.replace(/\*\s*$/, ""), 160), section: sectionOf(isBacked ? backed.get(el as HTMLSelectElement)! : el),
      placeholder: clip(el.getAttribute("placeholder") || "", 80),
      autocomplete: clip(el.getAttribute("autocomplete") || "", 60), required, hasValue: hasValue(el, group), options,
      maxLength: el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? Math.max(0, el.maxLength || 0) : 0,
      sensitive: sensitiveReason(el, lab.text), error: errorOf(el), step: "", ...(ui ? { ui } : {}),
    });
  }
  const step = currentStep(doc);
  fields.forEach((f) => (f.step = step));
  return { fields, elements, step, title: clip(doc.title, 120) };
}

function groupLabel(el: HTMLInputElement): { text: string; source: string } {
  const fs = el.closest("fieldset");
  const legend = fs?.querySelector(":scope > legend");
  if (legend) return { text: visibleText(legend), source: "legend" };
  const rg = el.closest("[role=radiogroup]");
  if (rg) {
    const l = rg.getAttribute("aria-label") || (rg.getAttribute("aria-labelledby") ? byId(rg, rg.getAttribute("aria-labelledby")!)?.textContent : "");
    if (l) return { text: clip(l), source: "aria" };
  }
  // a radio's own label is its choice ("MD"), not the question ("Degree"): look around the group instead
  const near = labelOf(el, false);
  return near.source === "title" || near.source === "placeholder" ? { text: "", source: "" } : near;
}
