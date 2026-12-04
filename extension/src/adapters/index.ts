import type { FieldKey } from "../shared/catalog";

/**
 * Portal adapters. An adapter adds portal-specific knowledge on top of the generic engine: field ids that are
 * known to hold a profile field, and pages where filling must never happen (attestation, signature, review/submit).
 *
 * Real portal adapters are added only from sanitized page samples and only switched on in CredFlow (Portals page)
 * after the portal's terms were checked and the adapter passed its tests. See docs/PORTAL-ADAPTERS.md.
 */
export type Adapter = {
  id: string;
  version: string;
  /** field name or id -> profile field, for fields the generic rules cannot read */
  knownFields: Record<string, FieldKey>;
  /** page paths where the extension must not fill anything */
  blockedPaths: RegExp[];
};

const generic: Adapter = { id: "generic", version: "1", knownFields: {}, blockedPaths: [/attest/i, /sign(ature)?\b/i, /submit/i, /review-and-submit/i] };

const mock: Adapter = {
  id: "mock", version: "1",
  knownFields: { prov_ident_7: "npi" }, // the mock portal hides the NPI behind a meaningless id to test adapter knowledge
  blockedPaths: [/attest/i, /submit/i],
};

const ADAPTERS: Record<string, Adapter> = { generic, mock };

export function adapterFor(id: string | undefined): Adapter {
  return (id && ADAPTERS[id]) || generic;
}
