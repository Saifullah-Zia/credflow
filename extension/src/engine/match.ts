import type { FieldKey } from "../shared/catalog";
import type { Confidence, Mapping, Match, ScannedField } from "../shared/types";
import { classify, fromAutocomplete, GENERIC } from "./rules";
import { normalize } from "./text";

const PHONE_KEYS = /(^|_)(phone|fax)$/;

/**
 * Decide which profile field each form field asks for. Deterministic only, in this order:
 *   saved mapping (approved by a manager) > autocomplete attribute > label > section + label > name/id attribute.
 * Sensitive fields are never matched. AI is not used here.
 */
export function matchFields(fields: ScannedField[], mappings: Mapping[] = []): { matches: Match[]; staleMappings: { id: number; label: string }[] } {
  const stale: { id: number; label: string }[] = [];
  const matches: Match[] = fields.map((f) => {
    const none = (reason: string): Match => ({ uid: f.uid, key: null, confidence: "low", reason, part: "" });
    if (f.sensitive) return none(f.sensitive);
    if (f.type === "checkbox") return none("Tick boxes are left to you");
    if (f.type === "file") return none("File upload");
    const fid = f.name || f.id;
    const saved = fid ? mappings.find((m) => m.field_id === fid) : undefined;
    if (saved) {
      const same = !saved.field_label || normalize(saved.field_label) === normalize(f.label);
      if (same) return { uid: f.uid, key: saved.profile_field, confidence: "high", reason: "Saved mapping", part: "", mappingId: saved.id };
      stale.push({ id: saved.id, label: f.label });
    }
    const ac = f.autocomplete && f.autocomplete !== "off" && f.autocomplete !== "on" ? fromAutocomplete(f.autocomplete) : null;
    const label = normalize(f.label);
    const section = normalize(f.section);
    const attrs = normalize(`${f.name} ${f.id}`.replace(/\d+/g, " "));
    const tryOne = (text: string, ctx: string, conf: Confidence, reason: string): Match | null => {
      if (!text) return null;
      const key = classify(text, ctx);
      return key ? { uid: f.uid, key, confidence: conf, reason, part: "" } : null;
    };
    if (ac) {
      // autocomplete knows the kind of value; the section still decides practice / mailing / billing
      let key: FieldKey = ac;
      if (/_(street|city|state|zip)$/.test(ac) && section) {
        const r = classify(`${section} ${ac.replace(/^.*_/, "")}`, section);
        if (r && r.replace(/^.*_/, "") === ac.replace(/^.*_/, "")) key = r;
      }
      return { uid: f.uid, key, confidence: "high", reason: "Page field type", part: "" };
    }
    const generic = GENERIC.test(label);
    const fromPlaceholder = !f.label || normalize(f.placeholder) === label;
    const sectionConf: Confidence = section.length <= 60 ? "high" : "medium";
    return (
      (!generic && tryOne(label, section, fromPlaceholder ? "medium" : "high", fromPlaceholder ? "Placeholder text" : "Label")) ||
      (section && tryOne(`${section} ${label}`, section, sectionConf, "Section and label")) ||
      (generic && tryOne(label, section, "medium", "Label (no section)")) ||
      tryOne(attrs, section, "medium", "Field name") ||
      none(f.label ? "No matching profile field" : "Field has no label")
    );
  });
  splitParts(fields, matches);
  return { matches, staleMappings: stale };
}

/** Phone typed in three boxes (3-3-4) and ZIP+4 in two boxes (5-4). */
function splitParts(fields: ScannedField[], matches: Match[]): void {
  for (let i = 0; i < fields.length; i++) {
    const m = matches[i];
    if (!m.key) continue;
    const f = fields[i];
    if (PHONE_KEYS.test(m.key) && f.maxLength === 3 && fields[i + 1]?.maxLength === 3 && fields[i + 2]?.maxLength === 4) {
      const parts = ["area", "prefix", "line"] as const;
      parts.forEach((p, k) => {
        const mm = matches[i + k];
        if (k === 0 || !mm.key || mm.key === m.key) Object.assign(mm, { key: m.key, part: p, confidence: m.confidence, reason: m.reason + " (split phone)" });
      });
      i += 2;
    } else if (/_zip$/.test(m.key) && f.maxLength === 5 && fields[i + 1]?.maxLength === 4) {
      const next = matches[i + 1];
      if (!next.key || next.key === m.key) {
        m.part = "zip5";
        Object.assign(next, { key: m.key, part: "zip4", confidence: m.confidence, reason: m.reason + " (ZIP+4)" });
      }
      i += 1;
    }
  }
}
