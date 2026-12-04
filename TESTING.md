# How to test CredFlow AI, step by step

Do the tests in order. Each one says what to do (**Do**), and what you should see (**Expect**). Tick the box when it matches.
If something does not match, note the test number and what you saw, and send it to me.

**Before you start**
- Run `start.bat` (or keep the app open) and go to http://localhost:3000.
- Sample data must be fresh. To reset it: open a terminal in `backend` and run `.venv\Scripts\python.exe -m app.seed --reset`.
- Test files are in the `test-documents` folder. They are fake and marked "SAMPLE – NOT VALID".
- You are in **demo AI mode** (yellow banner at the top) until you add the Claude API key.

---

## A. Sign-in and safety

**A1. Wrong password** ☐
- Do: sign in with `admin@yourcompany.com` and password `wrong123`.
- Expect: red message "Wrong email or password". You stay on the sign-in page.

**A2. Correct sign-in** ☐
- Do: sign in with `admin@yourcompany.com` and your own password.
- Expect: the Dashboard opens with "Good day, Admin" and a yellow "Demo AI mode" banner.

**A3. Change password** ☐
- Do: open Settings → My account. Enter the current password and a new one of 10+ characters, then click Change password.
- Expect: "Password changed". Log out and sign in with the new password: it works. The old one does not.

**A4. Two-factor sign-in (needs a phone)** ☐
- Do: Settings → Set up two-factor sign-in. Scan the QR code with Google Authenticator or Microsoft Authenticator, type the 6-digit code and click Turn on.
- Expect: Two-factor shows **On**. Log out and sign in: after the password, the app asks for a 6-digit code. A wrong code is refused; the code from your phone lets you in.

**A5. Pages are locked when signed out** ☐
- Do: log out, then type http://localhost:3000/providers in the address bar.
- Expect: you are sent back to the sign-in page.

---

## B. Dashboard (sample data)

**B1. Numbers** ☐
- Do: open Dashboard.
- Expect: Total enrollments **50**, AI pre-filled **9**, Need signature **4**, Submitted / waiting **12**, Approved **5**. The Approvals button in the top bar shows **4**.

**B2. Work queue** ☐
- Expect: red "Signature" items first (4 of them), then amber "Approve email" items (4). Then "Expiring" items such as "Dr. Ahmed Raza – DEA certificate expires in 18 days".
- Do: click Open on any item. Expect: it opens the right enrollment or page.

---

## C. Providers and master profile

**C1. Search** ☐
- Do: Providers → type `psych`.
- Expect: only **Dr. James Ortiz** (Psychiatry). Clear the box: all 5 return.

**C2. Profile and hidden SSN** ☐
- Do: open **Dr. Sara Malik**.
- Expect: SSN shows `•••-••-4821` and date of birth shows `••/••/1984`.
- Do: click Reveal. Expect: `123-45-4821` and `03/14/1984`. Click Hide: masked again.

**C3. Reveal is recorded** ☐
- Do: Settings → Audit log.
- Expect: a line "Revealed SSN/DOB for Dr. Sara Malik" with your name and the time.

**C4. Edit profile** ☐
- Do: Sara Malik → Edit profile. Change Phone to `(555) 999-0000` and click Save profile.
- Expect: "Profile saved", and the new phone shows. Reload the page (F5): it is still there, saved in PostgreSQL.

**C5. NPI check, not found** ☐
- Do: Sara Malik → Verify NPI with NPPES.
- Expect: "NPI 1234567890 was not found in the NPPES registry." The sample NPIs are fake, so this is correct.

**C6. NPI check, found** ☐
- Do: find any real doctor at https://npiregistry.cms.hhs.gov (public data) and copy their NPI. Edit Sara's NPI to that number, save, then click Verify NPI.
- Expect: the doctor's registered name, status Active, and taxonomy appear. The NPI card turns green, "Verified" with today's date.
- Afterwards, change the NPI back to `1234567890`.

---

## D. Add a new provider (wizard and uploads)

**D1. Validation** ☐
- Do: Add provider. Name `Dr. Test Provider`, NPI `123`, then click Next.
- Expect: "NPI must be 10 digits." Fix the NPI to `1000000004`, set Specialty `Internal Medicine`, State `TX` and an email, then click Next.

**D2. Upload test documents** ☐
- Do: drag all 6 files from `test-documents` into the box (or click Choose files).
- Expect: each file shows a green dot and "Saved". The types are recognized: State medical license, DEA certificate, Board certification, Malpractice COI, CAQH attestation, CV.

**D3. Check AI results** ☐
- Do: click Next: check AI results.
- Expect in **demo mode**: number and expiry are empty. Type them from the PDFs (click a file name to open it):
  - License `TX-Q99001`, expiry = the date in the PDF (about 25 days from today)
  - DEA `FT0000017`, Board `ABIM-TEST-4410`, Malpractice `POL-TEST-77812`, CAQH re-attestation date from the PDF
  - Date of birth `05/17/1985`
- Expect in **live mode** (after adding the key): these values are already filled in by Claude. Check them against the PDFs.
- Click Looks right – next.

**D4. Choose payers** ☐
- Do: leave all 10 payers ticked and "Pre-fill" ticked, then click Create provider.
- Expect: "Provider created – AI pre-filled 10 applications". The Enrollments tab shows all 10 as **AI pre-filled**.

**D5. Documents tab** ☐
- Expect: 6 documents with the numbers and dates you entered. The license shows a **red** chip "25 days" or similar.
- Do: click a file name. Expect: the PDF opens. It is decrypted only for you, and the Audit log records "Opened … for Dr. Test Provider".
- Do: click Edit on the CV, change type to `Diploma`, then Save. Expect: the type changes.

**D6. New provider appears everywhere** ☐
- Expect: Providers list shows 6 providers. Dashboard total is now **60**. Expirables "Next 30 days" includes Dr. Test Provider's license.

---

## E. Full enrollment flow, one payer from start to end

Use **Dr. Sara Malik → Cigna**, which starts as "Not started". Open it from Payer enrollments: Sara's row, Cigna column.

**E1. Pre-fill** ☐
- Do: click Pre-fill application.
- Expect: stage **AI pre-filled**, and Application data shows Legal name, NPI, License # `TX-M10147` with source `License_TX.pdf…`, DEA #, CAQH ID and so on. Tax ID and Practice address are empty (red) until you set them in Settings → Practice details.

**E2. Practice details** ☐
- Do: Settings → Practice details. Company name `My Test Company`, a TIN and an address, then Save. Go back to Sara → Cigna.
- Expect: Tax ID and Practice address are now filled, with source "Practice settings".

**E3. Signature** ☐
- Do: click Mark as sent for signature.
- Expect: stage **Needs signature**. The Dashboard queue has a new red item "Dr. Sara Malik – Cigna application needs provider signature".

**E4. Submit** ☐
- Do: set Submission date to **40 days ago**, add the note `Confirmation 12345`, then click Mark signed & submitted.
- Expect: stage **Submitted**, "Submitted … (day 40)". History shows "Signed and submitted to Cigna – Confirmation 12345".

**E5. Status check creates a follow-up** ☐
- Do: type `In review, no missing items` and click Record status check.
- Expect: the message "No decision after 30 days – a follow-up email was drafted for approval". Stage becomes **Follow-up due**. A "Follow-up draft" box appears, and the Approvals count goes up by 1.

**E6. Follow-up approval** ☐
- Do: open Follow-ups. Find "Dr. Sara Malik → Cigna" and change a word in the greeting line. In demo mode, leave the sentence "Could you please confirm the current status…" as it is, because the firmer rewrite looks for it.
- Do: click Make it firmer. Expect: the text now asks for a reply "within 5 business days".
- Do: click Approve & copy. Expect: it moves to History as **Approved** with your name. Paste (Ctrl+V) into Notepad: the email text is there. Sara → Cigna is back to **Submitted**.

**E7. Approval** ☐
- Do: on Sara → Cigna, click Approved…, enter Payer provider ID `CIG-55501` and an effective date, then click Save approval.
- Expect: stage **Approved** (green), with the payer ID and effective date in the header. The Dashboard "Approved" count goes up by 1.

**E8. Denial (another payer)** ☐
- Do: open Sara → BCBS (Submitted). Click Denied…, enter the reason `Panel closed`, then Record denial.
- Expect: stage **Not started**, a red "Previously denied" chip, and the reason in History.

**E9. Bulk pre-fill** ☐
- Do: Payer enrollments → AI pre-fill all not started.
- Expect: "AI pre-filled N applications". Only one "Not started ✕" cell remains: Sara → BCBS, which you denied in E8. Denied applications are not re-filled automatically.

---

## F. CAQH

**F1.** ☐ Open **Dr. James Ortiz** → CAQH tab.
- Expect: next re-attestation in **34 days** (amber). The commercial payers list shows some "Not authorized".
- Do: click Mark authorized on one. Expect: it turns **Authorized**.
- Do: click Email provider to re-attest. Expect: your email app opens a ready message to james.ortiz@example.com. Close it without sending.

---

## G. Expirables

**G1. Groups** ☐ (fresh sample data, before section D)
- Expect: Next 30 days **2** (Ahmed Raza DEA 18 days, Sara Malik license 21 days), 31–60 days **4**, 61–120 days **4**.

**G2. Request and record renewal** ☐
- Do: on Ahmed Raza's DEA, click Email provider. Expect: the email app opens a message, and the item shows "Renewal requested".
- Do: click Record renewal, pick a date next year, then Save. Expect: the item leaves the list, and in Ahmed's Documents the DEA has the new date.

---

## H. Team and permissions

**H1.** ☐ Settings → Team: add name `Test Specialist`, an email, role Specialist and a temporary password of 10+ characters.
- Do: open a private browser window and sign in as the specialist.
- Expect: they can work with providers. In Settings, AI model, Practice details and the toggles are greyed out, because only admins can change them.
- Do: as admin, click Deactivate on them. Expect: the specialist can no longer sign in.

---

## I. Data really is in PostgreSQL

**I1.** ☐ Close both app windows, run `start.bat` again and sign in.
- Expect: everything you changed is still there: Test Provider, Cigna approved, the audit log.

**I2.** ☐ (optional) Open pgAdmin → database **credflow** → Schemas → public → Tables.
- Expect: 10 tables (providers, documents, enrollments, followups, users, audit_log…). Right-click providers → View/Edit Data shows your providers.
- The SSN column (`ssn_enc`) is unreadable scrambled text, because it is encrypted. That is correct.

---

## J. Live AI (after you add the Claude API key)

1. Put the key in `backend/.env` (`ANTHROPIC_API_KEY=...`) and restart the backend window. The yellow banner disappears.
2. Repeat **D1–D3** with a new provider name.
   - Expect: Claude fills type, number, expiry, state, NPI and date of birth from the PDFs within a few seconds per file. Unclear values are marked "Check".
3. Repeat **E5–E6**.
   - Expect: the follow-up email is written by Claude, not the fixed template. It shows "drafted by Claude Sonnet 5.5".
4. Open AI cost & usage.
   - Expect: calls counted and a cost of a few cents for these tests.

---

## Reset after testing

To return to the clean sample data: in `backend` run `.venv\Scripts\python.exe -m app.seed --reset`.
Users, settings and the audit log are kept; providers and their data go back to the 5 samples.
