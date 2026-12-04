import type { FieldKey } from "../shared/catalog";
import type { FillResult, Match, ProviderField, ScannedField } from "../shared/types";
import { formatValue } from "./format";

export type RowStatus = "ready" | "check" | "has_value" | "missing" | "reveal" | "cant_format" | "unmatched" | "protected" | "filled" | "failed";

export type Row = {
  id: string; frameId: number; field: ScannedField; match: Match; profile: ProviderField | null; value: string;
  status: RowStatus; note: string; autoFill: boolean;
};

export const STATUS_TEXT: Record<RowStatus, string> = {
  ready: "Ready", check: "Check first", has_value: "Has text", missing: "Missing in CredFlow", reveal: "Needs confirm",
  cant_format: "Fill by hand", unmatched: "Not matched", protected: "Protected", filled: "Filled", failed: "Not filled",
};

/**
 * One row per form field. autoFill marks what "Fill confirmed fields" may fill on its own: an empty field,
 * a high-confidence match, and a value that was verified or entered by a team member (not an unreviewed AI read).
 */
export function buildRows(
  frames: { frameId: number; fields: ScannedField[]; matches: Match[] }[],
  profile: Map<FieldKey, ProviderField>,
  revealed: Map<FieldKey, string>,
  results: Map<string, FillResult>,
): Row[] {
  const rows: Row[] = [];
  for (const fr of frames) {
    fr.fields.forEach((f, i) => {
      const m = fr.matches[i];
      const id = `${fr.frameId}:${f.uid}`;
      const p = m.key ? profile.get(m.key) ?? null : null;
      let status: RowStatus, note = "", value = "";
      if (f.sensitive) { status = "protected"; note = f.sensitive; }
      else if (!m.key) { status = "unmatched"; note = m.reason; }
      else if (!p || !p.has_value) { status = "missing"; note = `${p?.label || m.key} is not in the CredFlow profile`; }
      else if (p.restricted && !revealed.has(m.key)) { status = "reveal"; note = "Restricted: confirm before it is sent to this page"; }
      else {
        const raw = p.restricted ? revealed.get(m.key)! : p.value;
        const fmt = formatValue(f, m.key, raw, m.part);
        if (!fmt.ok) { status = "cant_format"; note = fmt.reason; }
        else {
          value = fmt.value;
          if (fmt.loose && !f.hasValue) { status = "check"; note = `Closest choice in the list: ${fmt.text}. Check it.`; }
          else if (f.hasValue) { status = "has_value"; note = "The page already has text here. CredFlow keeps it unless you choose to replace it."; }
          else if (m.confidence !== "high" || p.trust === "unconfirmed") {
            status = "check";
            note = m.confidence !== "high" ? `Match is not certain (${m.reason})` : `${p.source}: read from a document, not reviewed yet`;
          } else { status = "ready"; note = `${m.reason} · ${p.source}`; }
        }
      }
      const r = results.get(id);
      if (r) { status = r.ok ? "filled" : "failed"; note = r.ok ? r.reason || note : r.reason; }
      rows.push({ id, frameId: fr.frameId, field: f, match: m, profile: p, value, status, note, autoFill: status === "ready" });
    });
  }
  return rows;
}

export function counts(rows: Row[]) {
  const c = { total: rows.length, matched: 0, ready: 0, check: 0, missing: 0, filled: 0, hasValue: 0, unmatched: 0, protected: 0, requiredEmpty: 0 };
  for (const r of rows) {
    if (r.match.key) c.matched++;
    if (r.status === "ready") c.ready++;
    if (r.status === "check" || r.status === "cant_format" || r.status === "reveal") c.check++;
    if (r.status === "missing") c.missing++;
    if (r.status === "filled") c.filled++;
    if (r.status === "has_value") c.hasValue++;
    if (r.status === "unmatched") c.unmatched++;
    if (r.status === "protected") c.protected++;
    if (r.field.required && !r.field.hasValue && r.status !== "filled") c.requiredEmpty++;
  }
  return c;
}
