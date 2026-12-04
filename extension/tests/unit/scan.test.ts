import { beforeEach, describe, expect, it } from "vitest";
import { scanDocument } from "../../src/engine/scan";
import { loadMock, setBody } from "./helpers";

describe("scanDocument on the classic mock page", () => {
  beforeEach(() => loadMock("classic.html"));

  it("reads table labels and section headings", () => {
    const { fields } = scanDocument(document);
    const by = (n: string) => fields.find((f) => f.name === n)!;
    expect(by("fname").label).toBe("First Name");
    expect(by("fname").required).toBe(true);
    expect(by("lic_no").label).toBe("Number");
    expect(by("lic_no").section).toBe("State license");
    expect(by("loc_city").section).toBe("Practice location");
    expect(by("ph_b").label).toBe("Office Phone prefix");
  });

  it("treats a radio group as one field with its choices", () => {
    const radios = scanDocument(document).fields.filter((f) => f.type === "radio");
    expect(radios).toHaveLength(1);
    expect(radios[0].label).toBe("Degree");
    expect(radios[0].options.map((o) => o.value)).toEqual(["MD", "DO", "NP"]);
  });

  it("marks SSN, birth date, password and bank fields as protected", () => {
    const { fields } = scanDocument(document);
    for (const n of ["ssn", "dob", "pw", "routing", "acct"]) expect(fields.find((f) => f.name === n)!.sensitive, n).not.toBe("");
    expect(fields.find((f) => f.name === "fname")!.sensitive).toBe("");
  });

  it("notes that a field has text but never reads the text", () => {
    const { fields } = scanDocument(document);
    const email = fields.find((f) => f.name === "contact_email")!;
    expect(email.hasValue).toBe(true);
    expect(JSON.stringify(fields)).not.toContain("frontdesk@example.test");
  });

  it("finds the current wizard step", () => {
    setBody('<ol class="steps"><li>1. Provider</li><li aria-current="step">2. Credentials</li></ol><label>License number <input name="x"></label>');
    expect(scanDocument(document).step).toBe("2. Credentials");
  });

  it("looks inside open shadow roots", () => {
    setBody('<div id="host"></div>');
    const root = document.getElementById("host")!.attachShadow({ mode: "open" });
    root.innerHTML = '<label for="s1">Last name</label><input id="s1" name="s1">';
    const f = scanDocument(document).fields.find((x) => x.name === "s1")!;
    expect(f.label).toBe("Last name");
  });

  it("skips disabled, hidden and buttons", () => {
    setBody('<input type="hidden" name="h"><input name="d" disabled aria-label="First name"><input type="submit" value="Go"><div hidden><input name="in_hidden" aria-label="NPI"></div><input name="ok" aria-label="NPI">');
    expect(scanDocument(document).fields.map((f) => f.name)).toEqual(["ok"]);
  });
});
