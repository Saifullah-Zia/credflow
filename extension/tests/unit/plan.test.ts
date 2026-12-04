import { beforeEach, describe, expect, it } from "vitest";
import { matchFields } from "../../src/engine/match";
import { buildRows, counts } from "../../src/engine/plan";
import { scanDocument } from "../../src/engine/scan";
import type { FieldKey } from "../../src/shared/catalog";
import { loadMock, profile, SAMPLE } from "./helpers";

describe("buildRows", () => {
  beforeEach(() => loadMock("classic.html"));
  const rows = (values = SAMPLE, trust: "verified" | "unconfirmed" = "verified", revealed = new Map<FieldKey, string>()) => {
    const { fields } = scanDocument(document);
    const { matches } = matchFields(fields, [{ id: 1, portal_id: 1, page: "", field_id: "prov_ident_7", field_label: "", profile_field: "npi", status: "approved" }]);
    const list = buildRows([{ frameId: 0, fields, matches }], profile(values, trust), revealed, new Map());
    return Object.fromEntries(list.map((r) => [r.field.name, r]));
  };

  it("gives each field a clear status", () => {
    const r = rows();
    expect(r.fname).toMatchObject({ status: "ready", value: "Alpha", autoFill: true });
    expect(r.contact_email.status).toBe("has_value");
    expect(r.ssn.status).toBe("protected");
    expect(r.langs.status).toBe("unmatched");
    expect(r.lic_exp).toMatchObject({ status: "ready", value: "09/30/2027" });
    expect(r.ph_c).toMatchObject({ value: "0199" });
    expect(r.prov_ident_7).toMatchObject({ status: "ready", value: "1234567893" });
  });

  it("shows missing profile values instead of inventing them", () => {
    const r = rows({ ...SAMPLE, last_name: "" });
    expect(r.lname).toMatchObject({ status: "missing", value: "" });
  });

  it("asks for a check before filling unreviewed values from a document", () => {
    const r = rows(SAMPLE, "unconfirmed");
    expect(r.fname).toMatchObject({ status: "check", autoFill: false });
  });

  it("counts what is left to do", () => {
    const { fields } = scanDocument(document);
    const { matches } = matchFields(fields);
    const c = counts(buildRows([{ frameId: 0, fields, matches }], profile(), new Map(), new Map()));
    expect(c.total).toBe(fields.length);
    expect(c.protected).toBe(5);
    expect(c.hasValue).toBe(1);
    expect(c.ready).toBeGreaterThan(10);
  });
});
