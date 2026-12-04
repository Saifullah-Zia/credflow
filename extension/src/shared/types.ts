import type { FieldKey } from "./catalog";

export type Trust = "verified" | "entered" | "unconfirmed" | "";

/** One provider value from CredFlow. Restricted values arrive masked until the employee confirms a reveal. */
export type ProviderField = {
  key: FieldKey; label: string; group: string; value: string; source: string; trust: Trust;
  restricted: boolean; has_value: boolean; masked?: string;
};

export type ExtUser = {
  id: number; name: string; email: string; role: string; role_label: string;
  can_fill: boolean; can_approve_mappings: boolean; can_reveal_tin: boolean; restricted: boolean;
};

export type Session = { token: string; expiresAt: string; idleMinutes: number; user: ExtUser; apiUrl: string };

export type ProviderRow = { id: number; name: string; npi: string; state: string; specialty: string; group: string; enrollments: number; open: number; approved: number };

export type Portal = {
  id: number; name: string; domain: string; adapter: string; adapter_version: string; automation: string;
  enabled: boolean; is_mock: boolean; test_status: string; last_tested_on: string | null; notes: string; fill_allowed: boolean;
  attach_allowed: boolean; supported_fields: string[];
};

export type Mapping = { id: number; portal_id: number; page: string; field_id: string; field_label: string; profile_field: FieldKey; status: string };

export type PortalMatch = { status: "allowed" | "disabled" | "restricted" | "not_listed"; message?: string; portal: Portal | null; mappings: Mapping[] };

/** A form control found on the page. Never carries the page's existing value, only whether it has one. */
export type ScannedField = {
  uid: string; tag: string; type: string; name: string; id: string; label: string; section: string; placeholder: string;
  autocomplete: string; required: boolean; hasValue: boolean; options: { value: string; text: string }[];
  maxLength: number; sensitive: string; error: string; step: string; frameId?: number;
  /** widget: a hidden select shown through a drop-down library's own box; combobox: a drop-down the page drew itself */
  ui?: "widget" | "combobox";
};

export type Confidence = "high" | "medium" | "low";
export type Part = "area" | "prefix" | "line" | "zip5" | "zip4" | "";

export type Match = { uid: string; key: FieldKey | null; confidence: Confidence; reason: string; part: Part; mappingId?: number };

export type FillItem = { uid: string; value: string; key: FieldKey; label: string; overwrite: boolean; part: Part };
/** noUndo: a choice clicked in the page's own drop-down, which Undo cannot put back. */
export type FillResult = { uid: string; ok: boolean; reason: string; noUndo?: boolean };
