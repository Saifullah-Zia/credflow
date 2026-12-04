# Adding a real payer portal

No real portal is switched on today. CAQH ProView, Availity, PECOS, Maryland ePREP, Virginia Medicaid PRSS, UnitedHealthcare, Aetna, Cigna, CareFirst and NPPES are listed in **Portals & autofill** with autofill **off** and no web address. Do not claim support for a portal until every step below is done.

## 1. Check the terms (a manager)

1. Read the portal's terms of use and any automation, bot or browser-extension clause.
2. Record what you found in the portal's **Notes and restrictions**, with the date.
3. Set **Automation** to:
   - **Autofill allowed**: the terms permit a person to use a form-filling tool while they review and submit
   - **Restricted**: allowed with limits (write them in the notes)
   - **Not allowed**: autofill stays off; staff use the extension's Provider values tab to copy by hand
4. If unclear, ask the payer's provider relations team in writing and keep the answer.

## 2. Collect sanitized page samples

- Sign in to the portal with a test or training account where possible.
- For each page of the application, save the page (Ctrl+S, "Webpage, HTML only").
- **Before the file leaves your computer**, replace every real value: names, NPIs, Tax IDs, addresses, emails, phone numbers, account numbers. Remove scripts, session ids and tokens from URLs and hidden inputs. If in doubt, do not share the file.
- Never commit samples that held real data. Rebuild them as clean pages in `mock-portal/` instead.

## 3. Try the generic engine first

Most portals need no adapter. Add a clean copy of each page to `mock-portal/` (for example `mock-portal/caqh-practice.html`) and a unit test that scans and matches it (see `tests/unit/match.test.ts`). If every field matches, skip to step 5.

## 4. Write an adapter (only when needed)

`src/adapters/index.ts`:

```ts
const caqh: Adapter = {
  id: "caqh", version: "1",
  knownFields: { "ctl00_Main_txtNPI": "npi" },             // field name or id -> profile field
  blockedPaths: [/attest/i, /review/i, /submit/i],          // never fill on these pages
};
```

- Use `knownFields` only for fields the rules cannot read (meaningless ids, no label).
- Add every attestation, signature, review or submit page to `blockedPaths`.
- Raise `version` on every change and set the same version on the portal in CredFlow.
- Prefer improving `src/engine/rules.ts` when a label is common across portals.
- Employees can also propose mappings from the panel; a manager approves them under **Portals & autofill → Field mappings**. If a portal renames a field label, its mapping is set aside for review automatically.

## 5. Test and switch on

1. `npm test` and `npm run test:e2e` pass, including the new mock pages.
2. A team member tries the real portal with a **sample** provider, fills, checks every value on the page, then undoes (or uses a test application that is never submitted).
3. In **Portals & autofill → Edit**: set the exact web address (for example `proview.caqh.org`, no `https://`, no wildcards), the adapter and its version, **Test result: Passing**, the test date, then **Autofill on**. CredFlow refuses to turn on a real portal without these.
4. Re-test after every portal redesign. When a test fails, set **Test result: Failing** and turn autofill off until it is fixed.
