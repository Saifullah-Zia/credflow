import { beforeEach, describe, expect, it } from "vitest";
import { classify, fromAutocomplete } from "../../src/engine/rules";
import { matchFields } from "../../src/engine/match";
import { scanDocument } from "../../src/engine/scan";
import { normalize } from "../../src/engine/text";
import type { Mapping } from "../../src/shared/types";
import { loadMock, setBody } from "./helpers";

const c = (label: string, section = "") => classify(normalize(label), normalize(section));

describe("classify", () => {
  it.each([
    ["First Name", "", "first_name"], ["Individual NPI", "", "npi"], ["Group NPI", "", "group_npi"], ["Federal Tax ID", "", "tin"],
    ["CAQH ProviderID", "", "caqh_id"], ["DEA Number", "", "dea_number"], ["DEA Expiration Date", "", "dea_expiry"],
    ["License #", "", "license_number"], ["License expiration date", "", "license_expiry"], ["Insurance carrier", "", "malpractice_carrier"],
    ["Policy number", "", "malpractice_policy"], ["Medical school name", "", "school_name"], ["Residency program", "", "residency_program"],
    ["City", "Mailing address", "mailing_city"], ["ZIP code", "Billing address", "billing_zip"], ["Office name", "", "practice_name"],
    ["Office phone", "", "practice_phone"], ["Email", "", "email"],
  ])("%s (%s) -> %s", (label, section, key) => expect(c(label, section)).toBe(key));

  it("does not guess on words it does not know", () => {
    expect(c("Languages spoken")).toBeNull();
    expect(c("License type")).toBeNull();
    expect(c("Address line 2")).toBeNull();
  });

  it("reads autocomplete tokens", () => {
    expect(fromAutocomplete("billing postal-code")).toBe("billing_zip");
    expect(fromAutocomplete("given-name")).toBe("first_name");
    expect(fromAutocomplete("cc-number")).toBeNull();
  });
});

describe("matchFields on the classic mock page", () => {
  beforeEach(() => loadMock("classic.html"));
  const run = (mappings: Mapping[] = []) => {
    const { fields } = scanDocument(document);
    const { matches } = matchFields(fields, mappings);
    return Object.fromEntries(fields.map((f, i) => [f.name, matches[i]]));
  };

  it("matches by label and by section plus label", () => {
    const m = run();
    expect(m.fname.key).toBe("first_name");
    expect(m.fname.confidence).toBe("high");
    expect(m.lic_no.key).toBe("license_number");
    expect(m.lic_state.key).toBe("license_state");
    expect(m.lic_exp.key).toBe("license_expiry");
    expect(m.loc_city.key).toBe("practice_city");
    expect(m.degree.key).toBe("suffix");
  });

  it("splits a phone typed in three boxes and ZIP+4 in two", () => {
    const m = run();
    expect([m.ph_a.part, m.ph_b.part, m.ph_c.part]).toEqual(["area", "prefix", "line"]);
    expect(new Set([m.ph_a.key, m.ph_b.key, m.ph_c.key])).toEqual(new Set(["practice_phone"]));
    expect([m.loc_zip5.part, m.loc_zip4.part]).toEqual(["zip5", "zip4"]);
  });

  it("never matches protected fields or tick boxes", () => {
    const m = run();
    for (const n of ["ssn", "dob", "pw", "routing", "acct", "accepting"]) expect(m[n].key, n).toBeNull();
    expect(m.langs.key).toBeNull();
  });

  it("uses a saved mapping first and flags it when the label changed", () => {
    const saved: Mapping = { id: 7, portal_id: 1, page: "", field_id: "prov_ident_7", field_label: "Provider identifier", profile_field: "npi", status: "approved" };
    expect(run([saved]).prov_ident_7).toMatchObject({ key: "npi", reason: "Saved mapping", mappingId: 7 });
    expect(run().prov_ident_7.key).toBeNull();
    const old = { ...saved, field_label: "Something else" };
    const { fields } = scanDocument(document);
    const { staleMappings } = matchFields(fields, [old]);
    expect(staleMappings).toEqual([{ id: 7, label: "Provider identifier" }]);
  });

  it("marks matches from placeholder text as uncertain", () => {
    setBody('<input name="q1" placeholder="Last name">');
    const { fields } = scanDocument(document);
    expect(matchFields(fields).matches[0]).toMatchObject({ key: "last_name", confidence: "medium" });
  });
});
