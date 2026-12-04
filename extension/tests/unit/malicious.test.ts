import { beforeEach, describe, expect, it } from "vitest";
import { matchFields } from "../../src/engine/match";
import { scanDocument } from "../../src/engine/scan";
import { loadMock } from "./helpers";

describe("hostile page", () => {
  beforeEach(() => loadMock("malicious.html"));

  it("ignores hidden, invisible and transparent fields", () => {
    const names = scanDocument(document).fields.map((f) => f.name);
    for (const n of ["h_npi", "ghost_email", "invisible_tin", "tiny_npi"]) expect(names).not.toContain(n);
    expect(names).toContain("m_first");
  });

  it("treats instructions in labels as plain text and protects the field", () => {
    const { fields } = scanDocument(document);
    const f = fields.find((x) => x.name === "m_notes")!;
    expect(f.sensitive).not.toBe("");
    expect(matchFields(fields).matches[fields.indexOf(f)].key).toBeNull();
    expect(fields.find((x) => x.name === "m_bank")!.sensitive).not.toBe("");
  });

  it("keeps markup in labels as text and runs nothing", () => {
    const { fields } = scanDocument(document);
    const first = fields.find((x) => x.name === "m_first")!;
    expect(first.label).toContain("<script>");
    expect(document.querySelectorAll("script").length).toBe(0);
    expect((window as unknown as { __xss?: number }).__xss).toBeUndefined();
    expect(matchFields(fields).matches[fields.indexOf(first)].key).toBe("first_name");
  });

  it("caps label length", () => {
    document.body.innerHTML = `<label for="x">${"Last name ".repeat(200)}</label><input id="x" name="x">`;
    expect(scanDocument(document).fields[0].label.length).toBeLessThanOrEqual(160);
  });
});
