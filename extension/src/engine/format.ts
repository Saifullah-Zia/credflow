import type { FieldKey } from "../shared/catalog";
import type { Part, ScannedField } from "../shared/types";
import { normalize } from "./text";

export const STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware",
  DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon",
  PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming", PR: "Puerto Rico",
};

/** loose: the closest choice in a list, not a certain one. The employee is asked to check it. */
export type Formatted = { ok: true; value: string; loose?: boolean; text?: string } | { ok: false; reason: string };

/** Ways portals write the same credential or answer. Used only to match a value to a choice in a list. */
const SYNONYMS: string[][] = [
  ["md", "doctor of medicine", "medical doctor", "allopathic physician"],
  ["do", "doctor of osteopathy", "doctor of osteopathic medicine", "osteopathic physician"],
  ["np", "nurse practitioner", "crnp", "certified registered nurse practitioner"],
  ["pmhnp", "pmhnp bc", "psychiatric mental health nurse practitioner", "psychiatric nurse practitioner"],
  ["fnp", "fnp bc", "fnp c", "family nurse practitioner"],
  ["aprn", "advanced practice registered nurse"],
  ["pa", "pa c", "physician assistant", "physician associate"],
  ["lcsw", "licensed clinical social worker"],
  ["lpc", "licensed professional counselor"],
  ["lcpc", "licensed clinical professional counselor"],
  ["lmft", "licensed marriage and family therapist", "marriage and family therapist"],
  ["psyd", "psy d", "doctor of psychology"],
  ["phd", "ph d", "doctor of philosophy"],
  ["rn", "registered nurse"],
  ["dnp", "doctor of nursing practice"],
  ["crna", "certified registered nurse anesthetist"],
  ["dds", "doctor of dental surgery"],
  ["dpm", "doctor of podiatric medicine"],
  ["od", "doctor of optometry"],
  ["male", "m"], ["female", "f"], ["yes", "y"], ["no", "n"],
];
const STOP = new Set(["of", "and", "the", "in", "for", "a", "an"]);
const words = (s: string) => normalize(s).split(" ").filter((w) => w && !STOP.has(w));

const isDateKey = (k: string) => /(expiry|issued|_start|_end|_grad)$/.test(k);
const isPhoneKey = (k: string) => /(^|_)(phone|fax)$/.test(k);
const isStateKey = (k: string) => /(^|_)state$/.test(k);

function hint(f: ScannedField): string {
  return `${f.placeholder} ${f.label}`.toLowerCase();
}

export function formatDate(iso: string, f: ScannedField): Formatted {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return { ok: false, reason: "Date on file is not in a known format" };
  const [, y, mo, d] = m;
  if (f.type === "date") return { ok: true, value: iso };
  if (f.type === "month") return { ok: true, value: `${y}-${mo}` };
  const h = hint(f);
  if (/yyyy-mm-dd/.test(h)) return { ok: true, value: iso };
  if (/mm\/yyyy|mm\/yy\b|month\/year/.test(h) || f.maxLength === 7) return { ok: true, value: `${mo}/${y}` };
  if (/dd\/mm\/yyyy/.test(h)) return { ok: true, value: `${d}/${mo}/${y}` };
  if (/mm-dd-yyyy/.test(h)) return { ok: true, value: `${mo}-${d}-${y}` };
  if (/mmddyyyy/.test(h) || f.maxLength === 8) return { ok: true, value: `${mo}${d}${y}` };
  return { ok: true, value: `${mo}/${d}/${y}` };
}

export function formatPhone(raw: string, f: ScannedField, part: Part): Formatted {
  let d = raw.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("1")) d = d.slice(1);
  if (d.length !== 10) return part ? { ok: false, reason: "Phone on file is not 10 digits" } : { ok: true, value: raw };
  if (part === "area") return { ok: true, value: d.slice(0, 3) };
  if (part === "prefix") return { ok: true, value: d.slice(3, 6) };
  if (part === "line") return { ok: true, value: d.slice(6) };
  const h = f.placeholder;
  if (f.maxLength === 10 || /^\d{10}$/.test(h.replace(/x/gi, "0"))) return { ok: true, value: d };
  if (h.includes("(")) return { ok: true, value: `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` };
  if (/\d{3}\.\d{3}/.test(h) || /x{3}\.x{3}/i.test(h)) return { ok: true, value: `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}` };
  return { ok: true, value: `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` };
}

/**
 * Pick the choice of a drop-down or radio group that means the same as the value. Never guesses between two:
 * exact text, then a known synonym ("NP" = "Nurse Practitioner"), then the value as a whole word inside one choice
 * ("NP - Nurse Practitioner"), then the closest choice by shared words, marked loose so the employee checks it.
 */
export function pickOption(value: string, options: { value: string; text: string }[], key: FieldKey): Formatted {
  const opts = options.filter((o) => o.value && !/^(-+.*|select.*|choose.*|please.*)$/i.test(o.text.trim()));
  const v = normalize(value);
  const wanted = new Set([v]);
  if (isStateKey(key)) {
    const up = value.trim().toUpperCase();
    if (STATES[up]) wanted.add(normalize(STATES[up]));
    const abbr = Object.entries(STATES).find(([, n]) => normalize(n) === v)?.[0];
    if (abbr) wanted.add(normalize(abbr));
  } else {
    for (const g of SYNONYMS) if (g.includes(v)) g.forEach((x) => wanted.add(x));
  }
  const one = (list: typeof opts): Formatted | null => (list.length === 1 ? { ok: true, value: list[0].value } : null);
  const exact = opts.filter((o) => wanted.has(normalize(o.value)) || wanted.has(normalize(o.text)));
  if (exact.length >= 1) return { ok: true, value: exact[0].value };
  // a whole word or phrase inside the choice: "NP - Nurse Practitioner", "Maryland (MD)"
  const inside = opts.filter((o) => [...wanted].some((w) => ` ${normalize(o.text)} `.includes(` ${w} `)));
  const r1 = one(inside);
  if (r1) return r1;
  if (inside.length > 1) {
    const atStart = inside.filter((o) => [...wanted].some((w) => `${normalize(o.text)} `.startsWith(`${w} `)));
    const r2 = one(atStart);
    if (r2) return r2;
    return { ok: false, reason: "Several choices could fit. Pick one by hand." };
  }
  if (v.length >= 4) {
    const near = opts.filter((o) => normalize(o.text).startsWith(v));
    const r3 = one(near);
    if (r3) return r3;
    if (near.length > 1) return { ok: false, reason: "Several choices could fit. Pick one by hand." };
  }
  // closest by shared words, only when one choice is clearly closer than the rest
  const want = new Set(words(value));
  if (want.size >= 2 && !isStateKey(key)) {
    const scored = opts.map((o) => {
      const ws = new Set(words(o.text));
      const common = [...want].filter((w) => ws.has(w)).length;
      return { o, score: common / new Set([...want, ...ws]).size, common };
    }).sort((a, b) => b.score - a.score);
    const [best, second] = scored;
    if (best && best.common >= 2 && best.score >= 0.5 && (!second || best.score - second.score >= 0.2))
      return { ok: true, value: best.o.value, loose: true, text: best.o.text };
  }
  return { ok: false, reason: "No matching choice in the list. Pick one by hand." };
}

/** Turn a CredFlow value into what this particular field expects. Refuses rather than cutting a value short. */
export function formatValue(f: ScannedField, key: FieldKey, value: string, part: Part = ""): Formatted {
  if (!value) return { ok: false, reason: "Not in the CredFlow profile" };
  let out: Formatted;
  if (f.tag === "select" || f.type === "radio") {
    let v = value;
    if (isDateKey(key)) return { ok: false, reason: "Date drop-downs are filled by hand" };
    if (part === "zip5") v = value.slice(0, 5);
    return pickOption(v, f.options, key);
  }
  if (f.type === "combobox") { // a drop-down the page drew itself: the choice is clicked on the page
    if (isDateKey(key)) return { ok: false, reason: "Date drop-downs are filled by hand" };
    return f.options.length ? pickOption(part === "zip5" ? value.slice(0, 5) : value, f.options, key) : { ok: true, value };
  }
  if (isDateKey(key)) out = formatDate(value, f);
  else if (isPhoneKey(key)) out = formatPhone(value, f, part);
  else if (/_zip$/.test(key)) {
    const [z5, z4 = ""] = value.split("-");
    if (part === "zip4") out = z4 ? { ok: true, value: z4 } : { ok: false, reason: "No ZIP+4 on file" };
    else if (part === "zip5" || f.maxLength === 5) out = { ok: true, value: z5 };
    else out = { ok: true, value };
  } else if (key === "tin") {
    const d = value.replace(/\D/g, "");
    out = { ok: true, value: f.maxLength === 9 || d.length !== 9 ? d : `${d.slice(0, 2)}-${d.slice(2)}` };
  } else if (key === "npi" || key === "group_npi") out = { ok: true, value: value.replace(/\D/g, "") };
  else if (isStateKey(key) && f.maxLength !== 2 && /state name|full state/.test(hint(f)) && STATES[value.toUpperCase()]) out = { ok: true, value: STATES[value.toUpperCase()] };
  else if (f.type === "email" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) out = { ok: false, reason: "Email on file does not look valid" };
  else out = { ok: true, value };
  if (out.ok && f.maxLength > 0 && out.value.length > f.maxLength) return { ok: false, reason: `Too long for this field (${f.maxLength} characters)` };
  return out;
}
