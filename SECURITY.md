# CredFlow AI security notes

How CredFlow protects provider data in the web app, the backend and the Chrome extension, and what is still open.
For hosting, see DEPLOY-RAILWAY.md.

## Data CredFlow holds

| Data | How it is stored | Who sees it |
|---|---|---|
| SSN, date of birth, two-factor secrets | Encrypted in the database (`ENCRYPTION_KEY`) | Masked; Reveal is logged |
| Uploaded documents | Encrypted files on disk or the Railway volume | People who can see the provider; every open is logged |
| Tax ID (TIN) | Database | Masked in the extension until confirmed by a permitted role |
| Everything else in a profile | Database | People who can see the provider |

The Chrome extension never receives SSN, date of birth or bank details. Those fields are not in its field list at all, and the extension refuses to fill any page field that looks like one (SSN, birth date, password, bank, routing, card, signature, attestation, one-time code).

## Accounts and roles

| Role | Can do |
|---|---|
| Super admin | Everything: settings, roles, security, all providers |
| Manager | All providers, provider assignments, portals, approving field mappings, reports |
| Credentialing specialist | Works on providers (all, or only assigned ones when access is limited) |
| View only | Reads; cannot change, fill, reveal or upload |

- **Provider access** (Settings → Provider access): "Everyone sees all providers" or "Specialists and viewers see only assigned providers". The backend applies the choice to every database query for the signed-in person (providers, documents, enrollments, licenses, locations, education, contacts, tasks, follow-ups, emails, activity), so a hidden provider returns "not found" on every route, in search, exports, the dashboard and the extension.
- Switching to assigned-only does not lock anyone out by surprise: assignments can be prepared first, and super admins and managers always see everyone.
- Passwords: bcrypt, 10+ characters, account lock after repeated failures, first sign-in forces a new password.
- Two-factor sign-in (TOTP) can be required for everyone (Settings → Require two-factor sign-in).
- Web sessions are HTTP-only cookies (Secure in production, SameSite=Lax).

## Chrome extension

- **Sign-in:** the employee signs in inside the extension with their CredFlow email, password and two-factor code. A user who still has a temporary password, or who must set up two-factor first, is refused until they finish that in the web app.
- **Session:** a random token (stored hashed on the server) that ends after `ext_session_hours` (default 8), after `ext_idle_minutes` without use (default 30), when the computer locks or goes idle, on Lock or Sign out, or when ended in Settings → Chrome extension sign-ins. The server checks expiry and idle time on every call, so a copied token stops working on its own.
- **Storage:** the token lives in `chrome.storage.session` (memory only, cleared when Chrome closes, not readable by content scripts). Provider values stay in the side panel's memory and are dropped on lock, sign-out or provider change. Nothing is written to disk.
- **Old personal keys** (`cfx_...`, from the first prototype) are read-only for a 14-day grace period and can be turned off at once in Settings. New keys can no longer be made.
- **Where it works:** only on portals a manager listed in **Portals & autofill**. A real portal stays off until its terms were read (automation "allowed"), its exact web address is set, and a passing test with a date is recorded. Chrome asks the employee to allow each portal site separately; the extension never asks for "all websites".
- **What it does on a page:** reads labels and whether a field already has text (never the page's own values), fills only what the employee chose, keeps existing text unless the employee confirms replacing it, warns before mixing two providers in one application, and can undo every fill. It never clicks, submits, signs or attaches files. Pages whose address looks like attestation, signature or submit are blocked.
- **Untrusted pages:** page text is treated as plain text, shortened, and never run or shown as HTML. Hidden, transparent and off-screen fields are ignored. Instructions written on a page ("ignore your rules...") have no effect: no AI reads the page, and matching is deterministic.
- **Tax ID:** masked until the employee confirms the form needs it; only roles listed in `ext_tin_roles` can confirm, and each use is logged.
- **Audit:** every scan, fill, undo, copy, highlight and Tax ID use is logged with the person, provider, site and **field names only, never values**.
- **Builds:** the production build refuses `http://`, `localhost` and office network addresses, and its content security policy only allows connections to the CredFlow address. No key, password or AI key is ever built into the extension.

## AI (Claude)

- AI is called only by the backend. `ANTHROPIC_API_KEY` is a backend variable and never reaches the browser or the extension.
- Until a Business Associate Agreement (BAA) with Anthropic covers this use, keep `ANTHROPIC_API_KEY` empty in production (the app runs in demo AI mode) and test AI only with made-up or de-identified data.
- AI never invents provider data. Values read from documents are marked "unconfirmed" until a person reviews them, and the extension does not auto-fill unconfirmed values.
- Nothing is sent to a payer without a person approving it.

## Secrets and the repository

- Never commit `backend/.env`, `credflow.db`, `storage/`, `backups/`, `*.zip`, `*.dump`, or `extension/.env.production` (all git-ignored).
- Tests and the mock portal use only invented names, numbers and addresses. Real provider data must never appear in tests, logs, screenshots or issues.
- Production secrets live in Railway variables and in an offline password manager, nowhere else.
- No default admin password exists. Production refuses to start for the first time without a real `ADMIN_EMAIL` and a 12+ character one-time `ADMIN_PASSWORD`; remove it after the first sign-in.

## Known gaps and next steps

- **Client IP in logs** comes from the `X-Forwarded-For` header. Behind Railway this is the real address, but a client can add its own value in front; treat logged IPs as a hint, not proof.
- **Extension store listing:** the extension asks for the `tabs` permission (to find the portal tab and follow page changes). A Chrome Web Store or Workspace listing must explain this.
- **Penetration test:** not done yet. Recommended before real provider data goes into production.
- **BAA** with Anthropic and with any email provider used for payer mail.

## Reporting a problem

Tell the CredFlow super admin directly. Do not post security problems or any provider data in GitHub issues.
