import { beforeEach, describe, expect, it } from "vitest";
import { fillElements } from "../../src/engine/fill";
import { formatValue, pickOption } from "../../src/engine/format";
import { matchFields } from "../../src/engine/match";
import { buildRows } from "../../src/engine/plan";
import { scanDocument } from "../../src/engine/scan";
import type { FillItem } from "../../src/shared/types";
import { loadMock, profile, SAMPLE, setBody } from "./helpers";

const P = { id: 7, name: "Test Provider Alpha" };
const item = (uid: string, value: string, key: FillItem["key"]): FillItem => ({ uid, value, key, label: key, overwrite: false, part: "" });

describe("drop-down lists the page drew itself", () => {
  beforeEach(() => loadMock("dropdowns.html"));

  it("finds plain lists, hidden lists behind a drawn box, button lists and type-ahead boxes, once each", () => {
    const { fields } = scanDocument(document);
    const got = fields.map((f) => [f.id, f.type, f.ui || "", f.label]);
    expect(got).toEqual([
      ["designation", "select", "", "Professional designation"],
      ["lic_state", "select", "widget", "License state"],
      ["prac_state", "select", "widget", "Practice location state"],
      ["spec", "combobox", "combobox", "Primary specialty"],
      ["city", "text", "combobox", "Practice city"],
      ["school_deg", "select", "", "Medical school degree"],
    ]);
    expect(fields.every((f) => !f.hasValue)).toBe(true);
  });

  it("matches them to profile fields and works out the choice", () => {
    const { fields } = scanDocument(document);
    const { matches } = matchFields(fields, []);
    expect(matches.map((m) => m.key)).toEqual(["suffix", "license_state", "practice_state", "specialty", "practice_city", "school_degree"]);
    const rows = buildRows([{ frameId: 0, fields, matches }], profile(SAMPLE), new Map(), new Map());
    expect(rows.map((r) => [r.status, r.value])).toEqual([
      ["ready", "2"],          // "MD" -> "MD - Doctor of Medicine"
      ["ready", "MD"],
      ["ready", "MD"],
      ["ready", "Family Medicine"],
      ["ready", "Testville"],
      ["missing", ""],         // not in the profile: the panel offers the page's own choices
    ]);
  });

  it("opens a button list and clicks the matching choice", async () => {
    const btn = document.getElementById("spec") as HTMLButtonElement;
    const ul = document.getElementById("spec_list")!;
    btn.addEventListener("click", () => {
      ul.innerHTML = ["Family Medicine - Sports Medicine", "Family Medicine", "Pediatrics"].map((t) => `<li role="option">${t}</li>`).join("");
      ul.hidden = false;
      ul.querySelectorAll("li").forEach((li) => li.addEventListener("click", () => { btn.textContent = li.textContent; ul.hidden = true; }));
    });
    const scan = scanDocument(document);
    const uid = scan.fields.find((f) => f.id === "spec")!.uid;
    const out = await fillElements(scan.elements, [item(uid, "Family Medicine", "specialty")], P, {});
    expect(out.results[0]).toMatchObject({ ok: true, noUndo: true });
    expect(btn.textContent).toBe("Family Medicine");
    expect(btn.style.outline).toContain("2px solid");
  });

  it("chooses in the drawn box when it ignores the hidden select", async () => {
    const box = document.getElementById("prac_state_box")!;
    const sel = document.getElementById("prac_state") as HTMLSelectElement;
    const shown = box.querySelector(".k-input")!;
    const ul = document.createElement("ul");
    box.parentElement!.appendChild(ul);
    box.addEventListener("click", () => {
      ul.innerHTML = ["District of Columbia", "Maryland", "Virginia"].map((t) => `<li class="k-list-item">${t}</li>`).join("");
      ul.querySelectorAll("li").forEach((li) => li.addEventListener("click", () => { shown.textContent = li.textContent; ul.innerHTML = ""; }));
    });
    const scan = scanDocument(document);
    const uid = scan.fields.find((f) => f.id === "prac_state")!.uid;
    const out = await fillElements(scan.elements, [item(uid, "MD", "practice_state")], P, {});
    expect(out.results[0]).toMatchObject({ ok: true });
    expect(sel.value).toBe("MD");
    expect(shown.textContent).toBe("Maryland");
    expect(box.style.outline).toContain("2px solid");
  });

  it("says so when a list never opens, and leaves the page as it was", async () => {
    const scan = scanDocument(document);
    const uid = scan.fields.find((f) => f.id === "spec")!.uid;
    const out = await fillElements(scan.elements, [item(uid, "Family Medicine", "specialty")], P, {});
    expect(out.results[0]).toMatchObject({ ok: false, reason: "The list did not open. Pick it by hand." });
    expect(document.getElementById("spec")!.textContent).toBe("Choose a specialty");
  });

  it("never presses a submit button to open a list", async () => {
    setBody(`<form><label for="d">Degree</label><button id="d" aria-haspopup="listbox">Choose</button></form>`);
    let submitted = false;
    document.querySelector("form")!.addEventListener("submit", (e) => { submitted = true; e.preventDefault(); });
    const scan = scanDocument(document);
    await fillElements(scan.elements, [item(scan.fields[0].uid, "MD", "suffix")], P, {});
    expect(submitted).toBe(false);
  });
});

describe("matching a value to a choice", () => {
  const o = (...t: string[]) => t.map((x, i) => ({ value: String(i + 1), text: x }));
  it("knows common ways to write a credential", () => {
    expect(pickOption("NP", o("Physician", "Nurse Practitioner", "Physician Assistant"), "suffix")).toEqual({ ok: true, value: "2" });
    expect(pickOption("PA", o("Physician", "Nurse Practitioner", "Physician Assistant"), "suffix")).toEqual({ ok: true, value: "3" });
    expect(pickOption("LCSW", o("Licensed Professional Counselor", "Licensed Clinical Social Worker"), "suffix")).toEqual({ ok: true, value: "2" });
    expect(pickOption("PMHNP", o("NP - Nurse Practitioner", "PMHNP-BC - Psychiatric NP"), "suffix")).toEqual({ ok: true, value: "2" });
  });
  it("finds the value inside a longer choice, preferring the one that starts with it", () => {
    expect(pickOption("VA", o("Maryland (MD)", "Virginia (VA)"), "license_state")).toEqual({ ok: true, value: "2" });
    expect(pickOption("NP", o("PMHNP - Psychiatric NP", "NP - Nurse Practitioner"), "suffix")).toEqual({ ok: true, value: "2" });
  });
  it("offers the closest choice only when it is clearly closest, and marks it for checking", () => {
    expect(pickOption("Internal Medicine Hospitalist", o("Internal Medicine", "Pediatrics"), "specialty"))
      .toEqual({ ok: true, value: "1", loose: true, text: "Internal Medicine" });
    expect(pickOption("Family Medicine", o("Family Medicine Adult", "Family Medicine Pediatric"), "specialty").ok).toBe(false);
  });
  it("marks a closest choice as 'check' in the plan, never 'ready'", () => {
    setBody(`<label>Specialty <select name="sp"><option value="">Select</option><option value="1">Internal Medicine</option><option value="2">Pediatrics</option></select></label>`);
    const { fields } = scanDocument(document);
    const { matches } = matchFields(fields, []);
    const [row] = buildRows([{ frameId: 0, fields, matches }], profile({ ...SAMPLE, specialty: "Internal Medicine Hospitalist" }), new Map(), new Map());
    expect(row.status).toBe("check");
    expect(row.note).toBe("Closest choice in the list: Internal Medicine. Check it.");
  });
  it("keeps date drop-downs for a person", () => {
    const f = scanDocument((setBody(`<label>License expiration <div role="combobox" aria-haspopup="listbox">Select</div></label>`), document)).fields[0];
    expect(formatValue(f, "license_expiry", "2027-09-30")).toMatchObject({ ok: false });
  });
});
