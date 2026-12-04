import { describe, expect, it } from "vitest";
import { formatDate, formatPhone, formatValue, pickOption } from "../../src/engine/format";
import type { ScannedField } from "../../src/shared/types";

const field = (o: Partial<ScannedField> = {}): ScannedField => ({
  uid: "c1", tag: "input", type: "text", name: "", id: "", label: "", section: "", placeholder: "", autocomplete: "", required: false,
  hasValue: false, options: [], maxLength: 0, sensitive: "", error: "", step: "", ...o,
});

describe("dates", () => {
  it("follows the field's format", () => {
    expect(formatDate("2027-09-30", field())).toEqual({ ok: true, value: "09/30/2027" });
    expect(formatDate("2027-09-30", field({ type: "date" }))).toEqual({ ok: true, value: "2027-09-30" });
    expect(formatDate("2027-09-30", field({ placeholder: "MM/YYYY" }))).toEqual({ ok: true, value: "09/2027" });
    expect(formatDate("2027-09-30", field({ maxLength: 8 }))).toEqual({ ok: true, value: "09302027" });
    expect(formatDate("Sept 2027", field()).ok).toBe(false);
  });
});

describe("phones", () => {
  it("formats and splits", () => {
    expect(formatPhone("(410) 555-0101", field(), "")).toEqual({ ok: true, value: "410-555-0101" });
    expect(formatPhone("410.555.0101", field({ placeholder: "(xxx) xxx-xxxx" }), "")).toEqual({ ok: true, value: "(410) 555-0101" });
    expect(formatPhone("4105550101", field(), "prefix")).toEqual({ ok: true, value: "555" });
    expect(formatPhone("555-0101", field(), "area").ok).toBe(false);
  });
});

describe("choices", () => {
  const states = [{ value: "", text: "-- Select --" }, { value: "VA", text: "Virginia" }, { value: "MD", text: "Maryland" }];
  it("matches state codes and names", () => {
    expect(pickOption("MD", states, "license_state")).toEqual({ ok: true, value: "MD" });
    expect(pickOption("MD", [{ value: "Maryland", text: "Maryland" }], "practice_state")).toEqual({ ok: true, value: "Maryland" });
    expect(pickOption("Maryland", states, "practice_state")).toEqual({ ok: true, value: "MD" });
  });
  it("refuses to guess between two choices", () => {
    const opts = [{ value: "1", text: "Family Medicine Adult" }, { value: "2", text: "Family Medicine Pediatric" }];
    expect(pickOption("Family Medicine", opts, "specialty").ok).toBe(false);
    expect(pickOption("Cardiology", opts, "specialty").ok).toBe(false);
  });
});

describe("formatValue", () => {
  it("never cuts a value short", () => {
    expect(formatValue(field({ maxLength: 5 }), "practice_street", "100 Test Avenue")).toMatchObject({ ok: false });
  });
  it("handles ZIP parts and NPI digits", () => {
    expect(formatValue(field({ maxLength: 5 }), "practice_zip", "20850-1234", "zip5")).toEqual({ ok: true, value: "20850" });
    expect(formatValue(field({ maxLength: 4 }), "practice_zip", "20850-1234", "zip4")).toEqual({ ok: true, value: "1234" });
    expect(formatValue(field(), "practice_zip", "20850", "zip4").ok).toBe(false);
    expect(formatValue(field(), "npi", "1234 567 893")).toEqual({ ok: true, value: "1234567893" });
  });
  it("leaves date drop-downs and empty values alone", () => {
    expect(formatValue(field({ tag: "select" }), "license_expiry", "2027-09-30").ok).toBe(false);
    expect(formatValue(field(), "npi", "").ok).toBe(false);
  });
});
