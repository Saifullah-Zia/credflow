# CredFlow AI – Credentialing Automation

Provider credentialing and payer enrollment workspace: master profiles, an encrypted document vault, AI document reading, the payer enrollment board, expirables, and follow-up emails that a person approves.

`prototype.html` is the original click-through design. The working app is in `backend/` and `frontend/`.

## Run it on this PC

1. **First time only:** double-click `setup.bat`.
2. Double-click `start.bat`. It opens two windows (backend and frontend) and then http://localhost:3000.
3. Sign in with **admin@yourcompany.com** and the first password printed in the backend window (or the `ADMIN_PASSWORD` you set in `backend/.env`). The app then asks you to choose your own password. Set up two-factor sign-in under **Settings, My account**.

To stop, close the two windows.

## Testing

Open **`TEST-GUIDE.html`** in your browser. It is a picture guide with 21 steps: each screenshot has the thing to click outlined in red, plus what you should see. The written version is `TESTING.md`.

## Demo AI mode vs. live AI

Without a Claude API key the app runs in **demo AI mode**. Everything works and nothing is charged:

| Feature | Demo mode | Live mode (key added) |
|---|---|---|
| Reading uploaded documents | Guesses the type from the file name; you type the number and expiry | Claude reads the PDF or image and fills type, number, dates, state, NPI and DOB, and flags unclear values |
| Follow-up emails | Fixed template | Claude writes each email; "Make it firmer" rewrites it |

**Turning on live AI:**
1. Get a key at https://console.anthropic.com → API Keys, and add billing credit.
2. Open `backend/.env` and set `ANTHROPIC_API_KEY=` followed by your key.
3. Restart the backend window. The yellow banner disappears.

Choose the model under **Settings → AI model**. Sonnet 5.5 is the default. Real spend is shown under **AI cost & usage**.

## Sending email (Google Workspace)

Emails go out from the mailbox in `backend/.env` (`SMTP_USER`), only after a person clicks **Send**. Google keeps a copy in that mailbox's **Sent** folder.

1. Sign in to Google as that mailbox. Turn on **2-Step Verification** (myaccount.google.com → Security).
2. Open https://myaccount.google.com/apppasswords, create an app password named "CredFlow", and copy the 16 letters.
3. In `backend/.env`, paste it after `SMTP_PASSWORD=`, save, and restart the backend window.
4. **Settings → Integrations** shows "Email sending: Connected". Click **Send test email**.

The first time you send a follow-up to a payer, type that payer's provider-enrollment email in the **To** box; the app remembers it.

## What is real and what is manual (MVP)

- **Real:** sign-in with two-factor codes, team members, encrypted SSN/DOB and encrypted file storage, audit log, document upload and AI reading, the NPI check against the public NPPES registry, the enrollment pipeline with history, expiry tracking, follow-up drafting and approval, and AI cost tracking.
- **Manual for now:** submitting on payer portals (PECOS, Availity, Onboard Pro and so on), CAQH ProView, OIG/SAM exclusion checks, and e-signature. The app gives you the pre-filled data and you record the result.

## Important before real provider data

- **Back up `backend/.env`.** If `ENCRYPTION_KEY` is lost, stored SSNs, dates of birth and files cannot be read.
- Real SSNs, dates of birth and licenses are protected health information (PHI). Before using real data, sign a Business Associate Agreement (BAA) with Anthropic and with your hosting provider. Use HTTPS (`COOKIE_SECURE=true`), and require two-factor sign-in for everyone.
- Playbooks marked "Confirm with your team" are templates. Review `backend/app/payers.py` with your specialists.

## Project layout

```
backend/   FastAPI + SQLAlchemy (Python 3.14)
  app/main.py        API entry point
  app/ai.py          Claude calls (and the demo-mode stand-ins)
  app/payers.py      payers, stages, playbooks
  app/routers/       API routes
  .env               secrets and settings (created on first start; never commit)
  credflow.db        local SQLite database
  storage/           encrypted uploaded files
frontend/  Next.js 16 + React (TypeScript); forwards /api/* to the backend
```

Reset the 5 sample providers: `cd backend` then `.venv\Scripts\python.exe -m app.seed --reset`.
To start with no sample data, set `SEED_SAMPLE_DATA=false` in `backend/.env` before the first start, or delete the sample providers in the app.

## Deploying to Railway (later)

1. Create a project with a **PostgreSQL** database.
2. **Backend service:** root directory `backend`, start command `uvicorn app.main:app --host 0.0.0.0 --port $PORT`. Variables: `DATABASE_URL` (from the Postgres service), `SECRET_KEY`, `ENCRYPTION_KEY` (copy from your local `.env` if you move data), `ANTHROPIC_API_KEY`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `COOKIE_SECURE=true`, `SEED_SAMPLE_DATA=false`. Attach a **volume** at `/app/storage` and set `STORAGE_DIR=/app/storage`.
3. **Frontend service:** root directory `frontend`, build `npm run build`, start `npm start`. Variable: `BACKEND_URL` set to the backend's internal Railway URL.
