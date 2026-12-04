import type { FillItem, FillResult } from "../shared/types";
import { pickOption, STATES } from "./format";
import { boxText, comboHasValue, isCombo, PLACEHOLDER_RE, SENSITIVE_RE, shownElement, type Control, widgetFor } from "./scan";
import { isVisible, normalize } from "./text";

type Native = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type UndoEntry = { el: Native; value: string; checked: boolean; outline: string; title: string | null };

export const MARK = "data-credflow-provider";

/** Set a value the way typing would, so React, Angular and plain pages all notice it. */
function setNative(el: Native, value: string): void {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.dispatchEvent(new FocusEvent("blur", { bubbles: false }));
  el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
}

/** Type into a search box without leaving it, so the page's list stays open. */
function typeInto(el: HTMLInputElement, text: string): void {
  el.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, text);
  el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
  el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }));
  el.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: text.slice(-1) || "a" }));
}

/** A mouse press the way a person makes one. Never on a submit button: there only the keyboard opens the list. */
function press(el: HTMLElement): void {
  const submits = el instanceof HTMLButtonElement && el.type === "submit" && !!el.form;
  const opt = { bubbles: true, cancelable: true, button: 0 };
  const Ptr = typeof PointerEvent === "undefined" ? MouseEvent : PointerEvent;
  el.dispatchEvent(new Ptr("pointerdown", opt));
  el.dispatchEvent(new MouseEvent("mousedown", opt));
  if (!submits) {
    el.dispatchEvent(new Ptr("pointerup", opt));
    el.dispatchEvent(new MouseEvent("mouseup", opt));
    el.click();
  } else el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "ArrowDown" }));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const OPTION_SEL = "[role=option], .select2-results__option, .chosen-results li.active-result, .k-list-item, .k-list .k-item, " +
  ".bootstrap-select .dropdown-menu li a, .ui-menu-item, .selectize-dropdown .option, .choices__item--choice";

/** The choices the drop-down shows now: its own list first, else any open list on the page. */
function openOptions(el: HTMLElement): HTMLElement[] {
  const root = el.getRootNode() as Document | ShadowRoot;
  const ids = `${el.getAttribute("aria-controls") || ""} ${el.getAttribute("aria-owns") || ""}`.split(/\s+/).filter(Boolean);
  const own = ids.flatMap((id) => Array.from(root.getElementById?.(id)?.querySelectorAll(OPTION_SEL) || []));
  const list = own.length ? own : Array.from(el.ownerDocument.querySelectorAll(OPTION_SEL));
  return (list as HTMLElement[]).filter((o) => isVisible(o) && o.getAttribute("aria-disabled") !== "true" && !o.classList.contains("disabled")
    && !PLACEHOLDER_RE.test((o.textContent || "").trim()));
}

async function waitOptions(el: HTMLElement, ms = 1500): Promise<HTMLElement[]> {
  for (let t = 0; t <= ms; t += 50) {
    const o = openOptions(el);
    if (o.length) return o;
    await sleep(50);
  }
  return [];
}

function closeList(el: HTMLElement): void {
  for (const t of [el, el.ownerDocument.activeElement as HTMLElement | null]) t?.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
}

const shows = (el: Element, text: string) => {
  const input = el instanceof HTMLInputElement ? el : el.querySelector("input:not([type=hidden])") as HTMLInputElement | null;
  const seen = normalize(`${input?.value || ""} ${boxText(el)}`); // a hidden select's own choices do not count
  const want = normalize(text);
  return !!want && seen.includes(want);
};

type Pick = { ok: boolean; reason: string };

/**
 * Open a drop-down the page drew itself and click the matching choice, the way a person would.
 * Choices are matched without guessing between two; a "closest" choice is reported so the employee checks it.
 */
async function pickCombo(el: HTMLElement, value: string, key: string): Promise<Pick> {
  const input = el instanceof HTMLInputElement ? el : el.querySelector("input:not([type=hidden])") as HTMLInputElement | null;
  const typing = !!input && isVisible(input) && !input.readOnly;
  const search = /(^|_)state$/.test(key) && STATES[value.trim().toUpperCase()] ? STATES[value.trim().toUpperCase()] : value;
  if (typing) {
    press(input!);
    typeInto(input!, search);
  } else press(el);
  let opts = await waitOptions(el);
  if (!opts.length && typing) { // some lists only show their choices for a shorter search
    typeInto(input!, search.slice(0, 3));
    opts = await waitOptions(el, 800);
  }
  if (!opts.length) {
    if (typing && input!.value === search) return { ok: true, reason: "Typed in. The page showed no list to choose from." };
    closeList(el);
    return { ok: false, reason: "The list did not open. Pick it by hand." };
  }
  const list = opts.map((o, i) => ({ value: String(i), text: (o.textContent || "").trim() }));
  const pick = pickOption(value, list, key as never);
  if (!pick.ok) { closeList(el); return { ok: false, reason: pick.reason }; }
  const opt = opts[Number(pick.value)];
  const text = list[Number(pick.value)].text;
  opt.scrollIntoView?.({ block: "nearest" });
  press(opt);
  await sleep(120);
  const box = el.isConnected ? el : null;
  if (box && !shows(box, text) && opt.getAttribute("aria-selected") !== "true") return { ok: false, reason: "The page did not take the choice. Pick it by hand." };
  return { ok: true, reason: pick.loose ? `Closest choice in the list: ${text}. Check it.` : "" };
}

function currentlyEmpty(group: Control[]): boolean {
  const el = group[0];
  if (el instanceof HTMLInputElement && (el.type === "radio" || el.type === "checkbox")) return !group.some((x) => (x as HTMLInputElement).checked);
  if (el instanceof HTMLSelectElement) return !el.value || el.selectedIndex <= 0 && PLACEHOLDER_RE.test(el.options[0]?.text.trim() || "");
  if (isCombo(el)) return !comboHasValue(el);
  return !((el as Native).value || "").trim();
}

function stillSafe(el: Control): boolean {
  if (el instanceof HTMLInputElement && (el.type === "password" || el.type === "file" || el.type === "hidden")) return false;
  return !SENSITIVE_RE.test(normalize(`${(el as HTMLInputElement).name || ""} ${el.id} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("autocomplete") || ""}`));
}

export type FillOutcome = { results: FillResult[]; undo: UndoEntry[] };

/**
 * Fill the chosen fields. A field that has text is left alone unless the employee chose to replace it (overwrite).
 * Drop-downs the page drew itself are opened and the matching choice is clicked. Nothing else is clicked,
 * and nothing is submitted or signed.
 */
export async function fillElements(elements: Map<string, Control[]>, items: FillItem[], provider: { id: number; name: string }, trust: Record<string, string>): Promise<FillOutcome> {
  const results: FillResult[] = [];
  const undo: UndoEntry[] = [];
  for (const it of items) {
    const group = elements.get(it.uid);
    if (!group || !group.length || !group[0].isConnected) { results.push({ uid: it.uid, ok: false, reason: "Field is no longer on the page. Scan again." }); continue; }
    const el = group[0];
    if (!stillSafe(el)) { results.push({ uid: it.uid, ok: false, reason: "Protected field" }); continue; }
    if ((el as HTMLInputElement).disabled || (el as HTMLInputElement).readOnly && !isCombo(el) || el.getAttribute("aria-disabled") === "true") {
      results.push({ uid: it.uid, ok: false, reason: "Field is locked by the page" }); continue;
    }
    if (!currentlyEmpty(group) && !it.overwrite) { results.push({ uid: it.uid, ok: false, reason: "Already has a value (kept)" }); continue; }
    let note = "", noUndo = false;
    if (isCombo(el)) {
      const r = await pickCombo(el, it.value, it.key);
      if (!r.ok) { results.push({ uid: it.uid, ok: false, reason: r.reason }); continue; }
      note = r.reason;
      noUndo = true;
    } else {
      for (const g of group as Native[]) undo.push({ el: g, value: g.value, checked: (g as HTMLInputElement).checked, outline: g.style.outline, title: g.getAttribute("title") });
      if (el instanceof HTMLInputElement && el.type === "radio") {
        const target = group.find((r) => (r as HTMLInputElement).value === it.value) as HTMLInputElement | undefined;
        if (!target) { results.push({ uid: it.uid, ok: false, reason: "Choice not found" }); continue; }
        if (!target.checked) target.click();
      } else {
        setNative(el as Native, it.value);
        if (el instanceof HTMLSelectElement) el.dispatchEvent(new Event("chosen:updated", { bubbles: true }));
      }
      const accepted = el instanceof HTMLInputElement && el.type === "radio" ? group.some((r) => (r as HTMLInputElement).checked && (r as HTMLInputElement).value === it.value)
        : (el as Native).value === it.value;
      if (!accepted) { results.push({ uid: it.uid, ok: false, reason: "The page changed the value. Check it." }); continue; }
      // a hidden select behind a drawn box: if the box did not follow, choose in the box like a person
      const widget = el instanceof HTMLSelectElement && !isVisible(el) ? widgetFor(el) : null;
      const optText = el instanceof HTMLSelectElement ? el.options[el.selectedIndex]?.text.trim() || "" : "";
      if (widget && optText && !shows(widget, optText)) {
        await sleep(60);
        if (!shows(widget, optText)) {
          const r = await pickCombo(widget, optText, it.key);
          if (!r.ok) { results.push({ uid: it.uid, ok: false, reason: r.reason }); continue; }
          noUndo = true;
        }
      }
    }
    el.setAttribute(MARK, `${provider.id}`);
    paint(shownElement(el), trust[it.key] === "verified" || trust[it.key] === "entered" ? "#16A34A" : "#D97706", "solid",
      `CredFlow: ${it.label} for ${provider.name}`);
    results.push({ uid: it.uid, ok: true, reason: note, ...(noUndo ? { noUndo } : {}) });
  }
  return { results, undo };
}

/** Put fields back exactly as they were before the last fill. */
export function undoEntries(entries: UndoEntry[]): number {
  let n = 0;
  for (const u of [...entries].reverse()) {
    if (!u.el.isConnected) continue;
    if (u.el instanceof HTMLInputElement && (u.el.type === "radio" || u.el.type === "checkbox")) {
      if (u.el.checked !== u.checked) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "checked")?.set;
        setter?.call(u.el, u.checked);
        u.el.dispatchEvent(new Event("click", { bubbles: true }));
        u.el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    } else if (u.el.value !== u.value) {
      setNative(u.el, u.value);
      if (u.el instanceof HTMLSelectElement) u.el.dispatchEvent(new Event("chosen:updated", { bubbles: true }));
    }
    const shown = shownElement(u.el);
    const old = painted.get(shown);
    if (old && shown !== u.el) {
      shown.style.outline = old.outline;
      shown.style.outlineOffset = old.offset;
      if (old.title === null) shown.removeAttribute("title"); else shown.setAttribute("title", old.title);
      painted.delete(shown);
      shown.removeAttribute("data-credflow-mark");
    }
    u.el.style.outline = u.outline;
    u.el.style.outlineOffset = "";
    if (u.title === null) u.el.removeAttribute("title"); else u.el.setAttribute("title", u.title);
    u.el.removeAttribute(MARK);
    n++;
  }
  return n;
}

const painted = new WeakMap<Element, { outline: string; offset: string; title: string | null }>();

export function paint(el: HTMLElement, color: string, style: "solid" | "dashed", title: string): void {
  if (!painted.has(el)) painted.set(el, { outline: el.style.outline, offset: el.style.outlineOffset, title: el.getAttribute("title") });
  el.style.outline = `2px ${style} ${color}`;
  el.style.outlineOffset = "1px";
  el.setAttribute("title", title);
  el.setAttribute("data-credflow-mark", "1");
}

export function clearPaint(root: Document): number {
  let n = 0;
  root.querySelectorAll("[data-credflow-mark]").forEach((el) => {
    const h = el as HTMLElement;
    const old = painted.get(h);
    if (old) {
      h.style.outline = old.outline;
      h.style.outlineOffset = old.offset;
      if (old.title === null) h.removeAttribute("title"); else h.setAttribute("title", old.title);
      painted.delete(h);
    }
    h.removeAttribute("data-credflow-mark");
    n++;
  });
  return n;
}

/** Which provider's values are already on this page (to stop mixing two providers in one application). */
export function providerOnPage(root: Document): string | null {
  const el = root.querySelector(`[${MARK}]`);
  return el ? el.getAttribute(MARK) : null;
}
