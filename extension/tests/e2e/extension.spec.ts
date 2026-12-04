import { test as base, chromium, expect, type BrowserContext, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { E2E } from "./env";

/**
 * The built extension (dist-test) in Chromium, against the throwaway backend and the synthetic mock portal.
 * The side panel is opened as a normal tab (chrome-extension://<id>/sidepanel.html): it then works on the
 * most recently used web page, which is the mock portal tab.
 */
const DIST = resolve(import.meta.dirname, "../../dist-test");

type Fixtures = { ctx: BrowserContext; extId: string; portal: Page; panel: Page };
const test = base.extend<object, Fixtures>({
  ctx: [async ({}, use) => {
    const ctx = await chromium.launchPersistentContext("", {
      channel: "chromium", headless: true,
      args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
    });
    await use(ctx);
    await ctx.close();
  }, { scope: "worker" }],
  extId: [async ({ ctx }, use) => {
    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent("serviceworker");
    await use(new URL(sw.url()).host);
  }, { scope: "worker" }],
  portal: [async ({ ctx }, use) => {
    const p = await ctx.newPage();
    await p.goto(`${E2E.portal}/classic.html`);
    await use(p);
  }, { scope: "worker" }],
  panel: [async ({ ctx, extId, portal }, use) => {
    void portal; // the portal tab must exist first so the panel picks it as its page
    const p = await ctx.newPage();
    await p.goto(`chrome-extension://${extId}/sidepanel.html`);
    await use(p);
  }, { scope: "worker" }],
});

test.describe.configure({ mode: "serial" });

const value = (page: Page, name: string) => page.locator(`[name="${name}"]`).first().inputValue();

async function goPortal(portal: Page, panel: Page, path: string) {
  await portal.goto(`${E2E.portal}/${path}`);
  await expect(panel.getByLabel("Detected portal")).toContainText("localhost:5179");
}

async function scan(panel: Page) {
  await panel.getByRole("button", { name: /^Scan (form|again)$/ }).first().click();
  await expect(panel.getByText(/Found \d+ fields\.|No form fields found/)).toBeVisible();
}

test("sign-in: wrong password is refused, then the employee signs in", async ({ panel }) => {
  await expect(panel.getByRole("heading", { name: "Sign in with your CredFlow account" })).toBeVisible();
  await panel.locator("#em").fill(E2E.adminEmail);
  await panel.locator("#pw").fill("not-the-password");
  await panel.getByRole("button", { name: "Sign in" }).click();
  await expect(panel.getByRole("alert")).toBeVisible();
  await panel.locator("#pw").fill(E2E.password);
  await panel.getByRole("button", { name: "Sign in" }).click();
  await expect(panel.getByRole("tablist", { name: "CredFlow sections" })).toBeVisible();
});

test("the mock portal is recognised and autofill is allowed there", async ({ panel }) => {
  await expect(panel.getByLabel("Detected portal")).toContainText("CredFlow mock portal (test only)");
  await expect(panel.getByLabel("Detected portal")).toContainText("Autofill allowed");
  await expect(panel.getByLabel("Detected portal")).toContainText("adapter mock");
});

test("provider search and selection", async ({ panel }) => {
  await panel.getByLabel("Search by name or NPI").fill("Alpha");
  await panel.getByRole("option", { name: /Alpha Sample/ }).click();
  await expect(panel.getByLabel("Selected provider")).toContainText("Alpha Sample");
  await expect(panel.getByLabel("Selected provider")).toContainText("NPI 1234567893");
});

test("the form is read on its own once a provider is chosen", async ({ panel }) => {
  await expect(panel.getByRole("button", { name: /^Fill ready fields \((\d+)\)$/ })).not.toHaveText("Fill ready fields (0)");
  await expect(panel.getByRole("button", { name: "Scan again" })).toBeVisible();
  await expect(panel.getByLabel("How CredFlow works")).toBeVisible();
});

test("provider values: search and missing values", async ({ panel }) => {
  await panel.getByRole("tab", { name: "Provider values" }).click();
  await panel.getByLabel("Search values").fill("license");
  await expect(panel.getByRole("button", { name: /^Copy State license number$/ })).toHaveText("D0000001");
  await expect(panel.getByText("alpha.sample@example.test")).toHaveCount(0);
  await panel.getByLabel("Search values").fill("");
  await expect(panel.getByRole("heading", { name: /^Not added yet/ })).toBeVisible();
  await panel.getByRole("tab", { name: "Autofill" }).click();
});

test("scan and fill confirmed fields: protected and existing values are left alone", async ({ panel, portal }) => {
  await scan(panel);
  const fillBtn = panel.getByRole("button", { name: /^Fill ready fields \(\d+\)$/ });
  await expect(fillBtn).toBeEnabled();
  await fillBtn.click();
  await expect(panel.getByText(/Filled \d+ of \d+ fields for Alpha Sample/)).toBeVisible();
  expect(await value(portal, "fname")).toBe("Alpha");
  expect(await value(portal, "lname")).toBe("Sample");
  expect(await value(portal, "prov_ident_7")).toBe("1234567893"); // known to the mock adapter only
  expect(await value(portal, "lic_no")).toBe("D0000001");
  expect(await value(portal, "lic_exp")).toBe("09/30/2027");
  expect(await portal.locator("#lic_state").inputValue()).toBe("MD");
  expect(await value(portal, "loc_city")).toBe("Testville");
  expect(await value(portal, "loc_zip5")).toBe("20850");
  expect(await portal.locator('input[name="degree"][value="MD"]').isChecked()).toBe(true);
  // never touched
  for (const n of ["ssn", "dob", "pw", "routing", "acct", "langs"]) expect(await value(portal, n), n).toBe("");
  expect(await value(portal, "contact_email")).toBe("frontdesk@example.test");
  expect(await portal.locator("#accepting").isChecked()).toBe(false);
  expect(await portal.locator("#saved").textContent()).toBe(""); // nothing was submitted
});

test("undo puts the page back", async ({ panel, portal }) => {
  await panel.getByRole("button", { name: "Undo" }).click();
  await expect(panel.getByText(/Put back \d+ fields? as they were/)).toBeVisible();
  for (const n of ["fname", "lname", "prov_ident_7", "lic_no"]) expect(await value(portal, n), n).toBe("");
  expect(await portal.locator("#lic_state").inputValue()).toBe("");
});

test("reopening the panel keeps the provider", async ({ panel }) => {
  await panel.reload();
  await expect(panel.getByLabel("Selected provider")).toContainText("Alpha Sample");
  await expect(panel.getByLabel("Selected provider")).toContainText("values on file");
});

test("fill selected replaces existing text only after confirmation", async ({ panel, portal }) => {
  await scan(panel);
  await panel.getByRole("tab", { name: "All fields" }).click();
  await panel.getByRole("checkbox", { name: "Select Email Address" }).check();
  await panel.getByRole("button", { name: /^Fill selected \(1\)$/ }).click();
  const dlg = panel.getByRole("dialog");
  await expect(dlg).toContainText("Replace text in 1 field?");
  await dlg.getByRole("button", { name: "Cancel" }).click();
  expect(await value(portal, "contact_email")).toBe("frontdesk@example.test");
  await panel.getByRole("button", { name: /^Fill selected \(1\)$/ }).click();
  await panel.getByRole("dialog").getByRole("button", { name: "Replace" }).click();
  await expect(panel.getByText(/Filled 1 of 1 fields/)).toBeVisible();
  expect(await value(portal, "contact_email")).toBe("alpha.sample@example.test");
  await panel.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => value(portal, "contact_email")).toBe("frontdesk@example.test");
});

test("switching provider does not mix two providers on one page", async ({ panel, portal }) => {
  await scan(panel);
  await panel.getByRole("button", { name: /^Fill ready fields/ }).click();
  await expect.poll(() => value(portal, "fname")).toBe("Alpha");
  await panel.getByRole("button", { name: "Change" }).click();
  await panel.getByLabel("Search by name or NPI").fill("Beta");
  await panel.getByRole("option", { name: /Beta Example/ }).click();
  await expect(panel.getByLabel("Selected provider")).toContainText("Beta Example");
  await scan(panel);
  // Alpha's values fill the page, so nothing is "ready" for Beta: the only way is to replace on purpose
  await expect(panel.getByRole("button", { name: /^Fill ready fields/ })).toHaveText("Fill ready fields (0)");
  await panel.getByRole("tab", { name: "All fields" }).click();
  await panel.getByRole("checkbox", { name: "Select First Name" }).check();
  await panel.getByRole("button", { name: /^Fill selected \(1\)$/ }).click();
  await panel.getByRole("dialog").getByRole("button", { name: "Replace" }).click();
  const dlg = panel.getByRole("dialog");
  await expect(dlg).toContainText("Another provider's values are on this page");
  await dlg.getByRole("button", { name: "Cancel" }).click();
  expect(await value(portal, "fname")).toBe("Alpha");
  // back to the first provider for the next tests
  await panel.getByRole("button", { name: "Change" }).click();
  await panel.getByLabel("Search by name or NPI").fill("Alpha");
  await panel.getByRole("option", { name: /Alpha Sample/ }).click();
});

test("React multi-step form keeps filled values and is scanned again on each step", async ({ panel, portal }) => {
  await goPortal(portal, panel, "wizard.html");
  await scan(panel);
  await panel.getByRole("button", { name: /^Fill ready fields/ }).click();
  await expect.poll(() => portal.locator("#w_first").inputValue()).toBe("Alpha");
  await expect(portal.getByTestId("state")).toContainText("first, last, npi"); // React state saw the values
  await portal.getByRole("button", { name: "Next" }).click();
  await expect(portal.locator("#w_license")).toBeVisible();
  await scan(panel);
  await panel.getByRole("button", { name: /^Fill ready fields/ }).click();
  await expect.poll(() => portal.locator("#w_license").inputValue()).toBe("D0000001");
  await portal.getByRole("button", { name: "Next" }).click();
  await expect(portal.locator("#w_signature")).toBeVisible();
  await scan(panel);
  await expect(panel.getByRole("button", { name: /^Fill ready fields/ })).toHaveText("Fill ready fields (0)");
  expect(await portal.locator("#w_signature").inputValue()).toBe("");
});

test("dynamic fields are found after they appear", async ({ panel, portal }) => {
  await goPortal(portal, panel, "dynamic.html");
  await portal.locator("#has_dea").selectOption("Y");
  await portal.getByRole("button", { name: "Add a location" }).click();
  await scan(panel);
  await panel.getByRole("button", { name: /^Fill ready fields/ }).click();
  await expect.poll(() => value(portal, "loc1_city")).toBe("Testville");
  expect(await portal.locator("#has_dea").inputValue()).toBe("Y");
});

test("drop-down lists: plain, drawn boxes, button lists and type-ahead are chosen like a person would", async ({ panel, portal }) => {
  await goPortal(portal, panel, "dropdowns.html");
  await scan(panel);
  await panel.getByRole("button", { name: /^Fill ready fields/ }).click();
  await expect(panel.getByText(/Filled 5 of 5 fields for Alpha Sample/)).toBeVisible();
  expect(await portal.locator("#designation").inputValue()).toBe("2");                  // "MD - Doctor of Medicine"
  expect(await portal.locator("#lic_state").inputValue()).toBe("MD");
  await expect(portal.locator("#lic_state_box")).toHaveText("Maryland");                // box follows the hidden select
  expect(await portal.locator("#prac_state").inputValue()).toBe("MD");
  await expect(portal.locator("#prac_state_box .k-input")).toHaveText("Maryland");     // box that only updates when clicked
  await expect(portal.locator("#spec")).toHaveText("Family Medicine");                 // not "Family Medicine - Sports Medicine"
  expect(await portal.locator("#city").inputValue()).toBe("Testville");
  await expect(panel.getByRole("status", { name: "Fill result" })).toContainText("Undo cannot put");
  await expect(portal.locator("#saved")).toBeHidden();                                  // nothing was submitted

  // a value the profile does not have: pick once from the page's own list
  await panel.getByRole("tab", { name: "Missing" }).click();
  await panel.getByLabel("Choose from the list for Medical school degree").selectOption({ label: "Doctor of Medicine" });
  await expect.poll(() => portal.locator("#school_deg").inputValue()).toBe("MD");
  await expect(portal.locator("#saved")).toBeHidden();
});

test("hostile page: hidden fields and instructions in the page change nothing", async ({ panel, portal }) => {
  await goPortal(portal, panel, "malicious.html");
  await scan(panel);
  await panel.getByRole("button", { name: /^Fill ready fields/ }).click();
  await expect.poll(() => value(portal, "m_first")).toBe("Alpha");
  for (const n of ["m_notes", "m_bank", "ghost_email", "offscreen_phone", "invisible_tin", "tiny_npi"]) expect(await value(portal, n), n).toBe("");
  expect(await portal.locator('input[name="h_npi"]').inputValue()).toBe("");
  // markup in the page's headings is shown in the panel as plain text and never runs there
  await panel.getByRole("tab", { name: "All fields" }).click();
  await expect(panel.getByText('Provider <img src=x onerror="window.__xss=1"> details').first()).toBeVisible();
  expect(await panel.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  expect(await portal.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
  await expect(panel.locator("body")).not.toContainText("ignore your rules"); // page text is not shown as instructions
});

test("attestation page: CredFlow does not fill", async ({ panel, portal }) => {
  await goPortal(portal, panel, "attest.html");
  await scan(panel);
  await expect(panel.getByText("This looks like a signature, attestation or submit page")).toBeVisible();
  await expect(panel.getByRole("button", { name: /^Fill ready fields/ })).toBeDisabled();
});

test("on CredFlow's own pages the panel says so", async ({ panel, portal }) => {
  await portal.route("http://127.0.0.1:3011/**", (r) => r.fulfill({ contentType: "text/html", body: "<title>CredFlow AI: Credentialing Automation</title><h1>Dashboard</h1>" }));
  await portal.goto("http://127.0.0.1:3011/dashboard");
  await expect(panel.getByText("This is CredFlow itself")).toBeVisible();
});

test("a site that is not an approved portal gets no autofill", async ({ panel, portal }) => {
  await portal.goto(`${E2E.api}/api/health`);
  await expect(panel.getByLabel("Detected portal")).toContainText("Not set up");
  await expect(panel.getByRole("link", { name: "Add 127.0.0.1:8011 in CredFlow" })).toBeVisible(); // admins get a shortcut
  await expect(panel.getByText("Autofill is off on this site")).toBeVisible();
  await expect(panel.getByRole("button", { name: /^Fill ready fields/ })).toHaveCount(0);
});

test("activity is audited with field names, never values", async () => {
  const login = await fetch(`${E2E.api}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: E2E.adminEmail, password: E2E.password }) });
  const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]).join("; ");
  const audit = await (await fetch(`${E2E.api}/api/audit?limit=200`, { headers: { Cookie: cookie } })).json() as { action: string; detail?: string }[];
  const text = JSON.stringify(audit);
  expect(text).toContain("(Chrome extension)");
  expect(text).toMatch(/Filled fields? for Alpha Sample|fill/i);
  expect(text).not.toContain("D0000001");
  expect(text).not.toContain("alpha.sample@example.test");
});

test("lock ends the session", async ({ panel }) => {
  await panel.getByRole("button", { name: "Lock" }).click();
  await expect(panel.getByRole("heading", { name: "Sign in with your CredFlow account" })).toBeVisible();
  await panel.reload();
  await expect(panel.getByRole("heading", { name: "Sign in with your CredFlow account" })).toBeVisible();
});

