import { beforeEach, describe, expect, it } from "vitest";
import { clearPaint, fillElements, MARK, providerOnPage, undoEntries } from "../../src/engine/fill";
import { scanDocument } from "../../src/engine/scan";
import type { FillItem } from "../../src/shared/types";
import { loadMock } from "./helpers";

const P = { id: 5, name: "Test Provider Alpha" };
const item = (uid: string, value: string, o: Partial<FillItem> = {}): FillItem => ({ uid, value, key: "first_name", label: "First name", overwrite: false, part: "", ...o });

describe("fillElements", () => {
  let scan: ReturnType<typeof scanDocument>;
  const uid = (name: string) => scan.fields.find((f) => f.name === name)!.uid;
  const el = (name: string) => document.querySelector(`[name="${name}"]`) as HTMLInputElement;
  beforeEach(() => { loadMock("classic.html"); scan = scanDocument(document); });

  it("fills empty fields and fires the events frameworks listen for", async () => {
    const seen: string[] = [];
    ["input", "change", "focusout"].forEach((t) => el("fname").addEventListener(t, () => seen.push(t)));
    const out = await fillElements(scan.elements, [item(uid("fname"), "Alpha")], P, { first_name: "verified" });
    expect(out.results).toEqual([{ uid: uid("fname"), ok: true, reason: "" }]);
    expect(el("fname").value).toBe("Alpha");
    expect(seen).toEqual(["input", "change", "focusout"]);
    expect(el("fname").getAttribute(MARK)).toBe("5");
    expect(providerOnPage(document)).toBe("5");
  });

  it("keeps text already on the page unless the employee chose to replace it", async () => {
    const u = uid("contact_email");
    let out = await fillElements(scan.elements, [item(u, "alpha@example.test", { key: "email" })], P, {});
    expect(out.results[0]).toMatchObject({ ok: false, reason: "Already has a value (kept)" });
    expect(el("contact_email").value).toBe("frontdesk@example.test");
    out = await fillElements(scan.elements, [item(u, "alpha@example.test", { key: "email", overwrite: true })], P, {});
    expect(out.results[0].ok).toBe(true);
    expect(el("contact_email").value).toBe("alpha@example.test");
    undoEntries(out.undo);
    expect(el("contact_email").value).toBe("frontdesk@example.test");
  });

  it("selects drop-down options and radio choices", async () => {
    const out = await fillElements(scan.elements, [item(uid("lic_state"), "MD", { key: "license_state" }), item(uid("degree"), "DO", { key: "suffix" })], P, {});
    expect(out.results.every((r) => r.ok)).toBe(true);
    expect((document.getElementById("lic_state") as HTMLSelectElement).value).toBe("MD");
    expect((document.querySelector('input[name="degree"][value="DO"]') as HTMLInputElement).checked).toBe(true);
  });

  it("refuses protected fields even when asked directly", async () => {
    const out = await fillElements(scan.elements, [item(uid("ssn"), "000-00-0000"), item(uid("pw"), "x"), item(uid("routing"), "1")], P, {});
    expect(out.results.map((r) => r.ok)).toEqual([false, false, false]);
    expect(el("ssn").value).toBe("");
  });

  it("undo puts every field back and removes the outlines", async () => {
    const out = await fillElements(scan.elements, [item(uid("fname"), "Alpha"), item(uid("lname"), "Provider", { key: "last_name" }), item(uid("degree"), "MD")], P, {});
    expect(undoEntries(out.undo)).toBeGreaterThan(0);
    expect(el("fname").value).toBe("");
    expect(el("lname").value).toBe("");
    expect(el("fname").style.outline).toBe("");
    expect((document.querySelector('input[name="degree"][value="MD"]') as HTMLInputElement).checked).toBe(false);
    expect(providerOnPage(document)).toBeNull();
  });

  it("reports fields that left the page", async () => {
    const u = uid("fname");
    el("fname").remove();
    expect((await fillElements(scan.elements, [item(u, "Alpha")], P, {})).results[0]).toMatchObject({ ok: false });
  });

  it("clears highlight outlines", async () => {
    await fillElements(scan.elements, [item(uid("fname"), "Alpha")], P, {});
    expect(clearPaint(document)).toBe(1);
    expect(el("fname").style.outline).toBe("");
  });
});
