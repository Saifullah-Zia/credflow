import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CATALOG, type FieldKey } from "../../src/shared/catalog";
import type { ProviderField } from "../../src/shared/types";

/** Load one of the synthetic mock portal pages into the jsdom document (its scripts do not run). */
export function loadMock(name: string): void {
  const html = readFileSync(resolve(import.meta.dirname, "../../mock-portal", name), "utf-8");
  const doc = new DOMParser().parseFromString(html, "text/html");
  document.title = doc.title;
  document.body.innerHTML = doc.body.innerHTML;
}

export function setBody(html: string): void {
  document.body.innerHTML = html;
}

/** A synthetic provider profile. Values are made up. */
export const SAMPLE: Partial<Record<FieldKey, string>> = {
  full_name: "Test Provider Alpha", first_name: "Alpha", middle_name: "Q", last_name: "Provider", suffix: "MD",
  npi: "1234567893", specialty: "Family Medicine", email: "alpha.provider@example.test", phone: "(410) 555-0101",
  practice_name: "Sample Family Practice", practice_street: "100 Test Avenue", practice_city: "Testville", practice_state: "MD",
  practice_zip: "20850-1234", practice_phone: "410-555-0199", license_number: "D0000001", license_state: "MD", license_expiry: "2027-09-30",
  dea_number: "AB0000001", dea_expiry: "2026-12-31", tin: "",
};

export function profile(values: Partial<Record<FieldKey, string>> = SAMPLE, trust: ProviderField["trust"] = "verified"): Map<FieldKey, ProviderField> {
  const m = new Map<FieldKey, ProviderField>();
  for (const k of Object.keys(CATALOG) as FieldKey[]) {
    const v = values[k] || "";
    const restricted = !!CATALOG[k].restricted;
    m.set(k, { key: k, label: CATALOG[k].label, group: CATALOG[k].group, value: restricted ? "" : v, source: v ? "Profile" : "",
      trust: v ? trust : "", restricted, has_value: !!v || (restricted && k in values && !!values[k]) });
  }
  return m;
}
