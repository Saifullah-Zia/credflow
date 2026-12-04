# Deploying CredFlow AI on Railway

This guide puts CredFlow on Railway as three services in one project:

| Service | What it is | Public? |
|---|---|---|
| `Postgres` | Railway PostgreSQL database | No |
| `backend` | FastAPI app (`backend/`) with a volume for encrypted documents | No (private network only) |
| `web` | Next.js app (`frontend/`). It serves the web app and forwards `/api/*` to the backend | Yes: `https://app.your-domain.com` |

The Chrome extension also talks to `https://app.your-domain.com`. The web service forwards its `/api` calls to the backend, so the backend never needs a public address.

The app stays a modular monolith. Local development (`start.bat`, SQLite, `backend/.env`) works the same as before.

---

## 1. Before you start

- Real provider data goes only into the production database. Never put it in GitHub, test files or screenshots.
- `backend/.env`, `credflow.db`, `storage/`, `backups/` and `*.zip` are git-ignored. Keep it that way.
- Generate the two production secrets once, on a trusted computer, and store them in your password manager **outside Railway**:

  ```
  python -c "import secrets; print(secrets.token_urlsafe(48))"                               # SECRET_KEY
  python -c "import base64, os; print(base64.urlsafe_b64encode(os.urandom(32)).decode())"   # ENCRYPTION_KEY
  ```

  If `ENCRYPTION_KEY` is lost, every stored SSN, birth date and uploaded document is unreadable, including those in backups. Moving existing local data? Use the `ENCRYPTION_KEY` from your local `backend/.env` instead of a new one.

## 2. Create the project

1. In Railway: **New project → Deploy from GitHub repo** and pick the repository.
2. **+ New → Database → PostgreSQL.** Rename it `Postgres`.

## 3. Backend service

1. **+ New → GitHub repo** (same repo). Rename the service `backend`.
2. **Settings → Source → Root directory:** `backend`. Railway reads `backend/railway.json`:
   - start: `uvicorn app.main:app --host :: --port $PORT --proxy-headers --forwarded-allow-ips=*`
   - health check: `GET /api/health` (checks the database too; returns 503 when it is down)
   - Python version from `backend/.python-version`
3. **Settings → Networking:** do **not** generate a public domain. Note the private address (`backend.railway.internal`).
4. **Volume:** right-click the service → **Attach volume**, mount path `/data`.
5. **Variables:**

   | Variable | Value |
   |---|---|
   | `ENVIRONMENT` | `production` |
   | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
   | `SECRET_KEY` | from step 1 |
   | `ENCRYPTION_KEY` | from step 1 |
   | `STORAGE_DIR` | `/data/storage` |
   | `ADMIN_EMAIL` | your real work email (first start only) |
   | `ADMIN_PASSWORD` | a strong one-time password, 12+ characters (first start only) |
   | `RUN_JOBS` | `true` |
   | `LOG_LEVEL` | `INFO` |
   | `ANTHROPIC_API_KEY` | empty until a BAA with Anthropic is in place (see SECURITY.md) |
   | `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM_NAME` | optional, for sending approved emails |
   | `CORS_ORIGINS` | leave empty (everything goes through the web domain) |

   In production the backend refuses to start if `DATABASE_URL`, `SECRET_KEY` or `ENCRYPTION_KEY` is missing, if the database is SQLite, or (on the very first start) if the admin email is the placeholder or the password is short. Sample providers and the mock test portal are never loaded in production.

6. Deploy. In the logs you should see the tables being created and `Created super admin ...`.
7. **After the first sign-in** (the app makes the admin choose a new password and you should turn on two-factor sign-in): **delete `ADMIN_PASSWORD`** from the variables.

## 4. Web service

1. **+ New → GitHub repo** (same repo). Rename it `web`.
2. **Root directory:** `frontend`. Railway reads `frontend/railway.json` (build `npm run build`, start `next start` on `$PORT`, health check `/login`) and the Node version from `frontend/.nvmrc`.
3. **Variables:** `BACKEND_URL` = `http://${{backend.RAILWAY_PRIVATE_DOMAIN}}:8000`
   and on the **backend** service add `PORT=8000` so the address stays fixed. Next.js reads `BACKEND_URL` **at build time**, so redeploy `web` after changing it.
4. **Settings → Networking → Custom domain:** `app.your-domain.com`. Add the CNAME record Railway shows at your DNS provider. Railway issues the HTTPS certificate on its own. Keep the `*.up.railway.app` domain only for testing, or remove it.

Open `https://app.your-domain.com`, sign in as the admin, choose your password, set up two-factor sign-in, then turn on **Settings → Require two-factor sign-in**.

## 5. Chrome extension for production

See `extension/README.md`. In short: copy `extension/.env.production.example` to `extension/.env.production`, set both addresses to `https://app.your-domain.com`, run `npm run build`, and load `extension/dist` (Load unpacked) or package it for your Google Workspace. The production build refuses `http://`, `localhost` and office network addresses.

## 6. Database changes (migrations)

- The backend creates new tables and adds new columns on start (`app/db.py`, `migrate()`), and only ever **adds** (a few new columns get a one-time fill from existing data). It never drops or renames tables or columns.
- Startup runs under a PostgreSQL advisory lock, so two instances starting together cannot migrate at the same time.
- Before a deploy that changes `models.py`, take a manual backup (section 8). Test the deploy on a Railway **staging environment** first (Project → Environments → duplicate production, with its own database and no real data).
- To roll back code, redeploy the previous deployment in Railway. Added columns stay in place and are harmless to the older code.

## 7. Background jobs

- The daily check, weekly report and inbox reader run inside the backend process when `RUN_JOBS=true`.
- Every run is recorded in the `job_runs` table with a unique key per period (for example `daily:2026-12-04`). A second instance, or a restart in the middle of the day, finds the key and does not run the job again. A failed run is retried up to 3 times and is shown in Settings and on the dashboard.
- Keep the backend at **1 replica**. If you ever add replicas, set `RUN_JOBS=false` on all but one.

## 8. Backups and recovery

**What must be backed up:** the PostgreSQL database, the `/data/storage` volume (encrypted documents) and, separately and offline, `SECRET_KEY` and `ENCRYPTION_KEY`.

- **Database:** turn on Railway's Postgres backups (database service → Backups) with a daily schedule. In addition, at least weekly, make an off-site dump from a trusted computer:
  ```
  pg_dump --format=custom --file=credflow-YYYY-MM-DD.dump "<DATABASE_PUBLIC_URL from the Postgres service>"
  ```
  Store dumps encrypted (for example in a company drive with restricted access). Never commit them.
- **Documents volume:** use Railway volume backups (service → Volume → Backups) on a daily schedule.
- **Restore test:** once a quarter, restore the latest dump into a staging environment with the same `ENCRYPTION_KEY`, and open one document and one masked SSN to confirm they decrypt.
- **Recovery:**
  1. Create a new Postgres (or restore the Railway backup in place).
  2. `pg_restore --clean --no-owner --dbname "<new DATABASE_PUBLIC_URL>" credflow-YYYY-MM-DD.dump`
  3. Restore the volume backup to `/data`.
  4. Point `DATABASE_URL` at the restored database, keep the same `SECRET_KEY` and `ENCRYPTION_KEY`, redeploy, and check `/api/health`.
  5. If `SECRET_KEY` changed, everyone is signed out and must sign in again; nothing else is lost.

## 9. Logs and monitoring

- Logs go to stdout and appear in Railway's log view. They contain request errors and job results, never document contents, SSNs or Tax IDs.
- Set up a Railway alert (or an outside uptime monitor) on `https://app.your-domain.com/login` and watch for failed health checks on `backend`.
- The in-app **Settings → Audit log** shows sign-ins, reveals, document opens, setting changes and every Chrome extension action (field names only, never values).

## 10. Checklist before real data goes in

- [ ] `ENVIRONMENT=production` on the backend; backend has no public domain
- [ ] Secrets stored outside Railway; `ADMIN_PASSWORD` removed after the first sign-in
- [ ] Two-factor sign-in required for everyone
- [ ] Custom domain with HTTPS works; the Railway test domain removed or unused
- [ ] Postgres and volume backups scheduled; one restore tested
- [ ] `ANTHROPIC_API_KEY` empty until a BAA is signed (see SECURITY.md)
- [ ] Only the team's real accounts exist (no test users)
