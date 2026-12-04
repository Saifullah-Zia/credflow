# CredFlow AI: Chrome extension

A Manifest V3 extension (TypeScript, React, Vite) that helps the credentialing team fill payer portal forms from CredFlow provider profiles. It opens as a Chrome side panel. The employee reviews every field and submits the form themselves: the extension never clicks, submits, signs or attaches anything.

Security details: `../SECURITY.md`. Adding a real portal: `docs/PORTAL-ADAPTERS.md`.

## What it does

- Sign in with your CredFlow account (password and two-factor code). Sessions end on their own (see SECURITY.md).
- Search providers by name, NPI, state, specialty, group or enrollment status. You only see providers you are allowed to see.
- Detect the portal in the active tab and show whether autofill is allowed there.
- Scan the form: labels, sections, drop-downs, radio groups, split phone and ZIP+4 boxes, multi-step and dynamic forms, open shadow DOM, frames.
- Match fields to profile values deterministically (saved mappings, then the page's autocomplete hints, then labels and section headings, then field names). No AI is used.
- **Fill ready fields**: empty fields with a certain match and a verified or team-entered value.
- **Fill selected**: fields you tick. Replacing text already on the page needs a confirmation.
- Reads the form on its own once a provider is chosen on an allowed portal (filling always needs your click).
- Remembers the provider you are working on, and your last 5, until you lock or close Chrome.
- After a fill, a short summary says what to check, what is missing in CredFlow (with a link to add it) and which required fields are still empty.
- Drop-down lists: plain lists, and the custom lists many portals draw themselves (it opens the list and clicks the right choice, the way a person does). It understands common spellings ("NP" = "Nurse Practitioner", "VA" = "Virginia"). A closest choice is marked **Check first**, never filled on its own. When nothing fits, the row offers **Choose from the list** with the page's own choices. Undo cannot put back a choice clicked in a custom list.
- Undo the last fill, highlight missing and uncertain fields, search and click-to-copy values on any site, propose a field mapping for a manager to approve.

## Build and run

Requires Node 24 (Node 20.19+ works).

```
cd extension
npm install
npm run build:dev        # dist-dev/  -> local backend http://localhost:8000
npm run build            # dist/      -> production, needs .env.production (https only)
npm run dev              # dist-dev/, rebuilt on every change
```

### Load it in Chrome (development)

1. Start CredFlow locally (`start.bat`) so the backend runs on http://localhost:8000.
2. `npm run build:dev`
3. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, choose `extension/dist-dev`.
4. Pin CredFlow and click its icon (or press **Alt+Shift+C**): the panel opens. Sign in with your CredFlow account. A temporary password must be changed in the web app first.

After that, the development copy updates itself: each new build (`npm run build:dev`, or `npm run dev` which rebuilds on every change) makes an open panel reload on its own. Only when the background worker or the manifest changes does Chrome restart the extension and close the panel; click the icon to open it again. A portal tab that was open before a rebuild keeps the old page script until you reload that tab.

### Try it on the mock portal

```
npm run mock             # synthetic test portal on http://localhost:5179
```

Open http://localhost:5179 in the same window. Pages: classic form, React multi-step wizard, dynamic form, drop-down lists, hostile page, attestation page. The local backend lists it as "CredFlow mock portal (test only)". It exists only outside production and holds no real data. Use the sample providers, never real ones.

### Production

1. Copy `.env.production.example` to `.env.production` and set both addresses to your web domain, for example `https://app.your-domain.com`. The file holds no secrets but is git-ignored so each deployment keeps its own.
2. `npm run build` → `dist/`. The build stops if an address is not `https`, points at `localhost` or an office network address.
3. Install for the team:
   - **First weeks:** Load unpacked from a shared copy of `dist/` on each computer.
   - **Later:** publish privately to your Google Workspace (Chrome Web Store, visibility "Private") or push it with Chrome enterprise policy. The store listing must explain each permission (below).

#### Same extension id everywhere

Unpacked extensions get an id from their folder path, so it differs between computers. To fix it, create a key once and keep the private part safe:

```
openssl genrsa 2048 > credflow-extension.pem                                     # keep private, never commit
openssl rsa -in credflow-extension.pem -pubout -outform DER | openssl base64 -A  # paste into VITE_EXTENSION_KEY
```

Only needed for unpacked installs, or if you later set `CORS_ORIGINS` to call the backend on its own domain. The recommended setup (extension → web domain → private backend) needs no CORS entry.

## Permissions

| Permission | Why |
|---|---|
| `sidePanel` | The CredFlow panel next to the portal |
| `storage` | The sign-in (memory only) and small preferences |
| `scripting`, `activeTab` | Read and fill the form in the tab you are working in, only when you click |
| `tabs` | Know which tab holds the portal and when its page changes |
| `idle`, `alarms` | Sign out when the computer locks or idles, and when the session time ends |
| Host: the CredFlow address | Talk to CredFlow |
| Optional host `https://*/*` | Asked **one portal site at a time** when you allow CredFlow on it; never all at once |

## Tests

```
npm run typecheck
npm test                 # Vitest unit tests (scanner, rules, matching, formats, fill and undo, plan, API, hostile pages)
npm run test:e2e         # builds dist-test, then Playwright drives the real extension in Chromium
```

The end-to-end run starts its own throwaway backend on http://127.0.0.1:8011 with an empty temporary SQLite database, adds two made-up providers, and serves the mock portal on http://localhost:5179. It never touches `backend/credflow.db`, `backend/storage` or `backend/.env`. It covers: sign-in, portal detection, provider search, scan, fill confirmed, protected fields, existing text, undo, fill selected with replace confirmation, two providers on one page, React multi-step, dynamic fields, hostile page, attestation page, unlisted site, audit log content and lock.

Ports 8011 and 5179 must be free.

## Layout

```
src/
  background/   service worker: session end alarm, idle and screen lock
  content/      injected into the portal tab on demand: scan, fill, undo, highlight
  engine/       scan, rules, match, format, fill, plan (pure logic, unit tested)
  adapters/     portal-specific knowledge (see docs/PORTAL-ADAPTERS.md)
  shared/       API client, session, field catalog (kept in sync with backend/app/ext_fields.py by a backend test)
  sidepanel/    the panel UI (React)
mock-portal/    synthetic test pages
tests/unit, tests/e2e
scripts/build.mjs   builds pages, worker and content script, and writes manifest.json per mode
```
