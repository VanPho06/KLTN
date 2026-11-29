# SHMS S1 Patient & OTP automated tests

Run from SHMS root with `pnpm dev` running in another terminal. Node.js 22+, Docker Compose, local MongoDB container `mongo` and mongosh are required. The script uses local gateway :3000 and S1 :3001 and reads the S1 database name from health/ready. MongoDB preflight is mandatory to avoid modifying an existing account unintentionally. The DB connection assumes the local Compose MongoDB instance is accessible via mongosh without extra authentication. No dependencies are installed.

Extract the ZIP into `E:\KLTN\SHMS\infrastructure\tests` (the ZIP already contains the `shms-s1-patient-tests` folder).

## No SMS (default)

```powershell
cd E:\KLTN\SHMS
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\infrastructure\tests\shms-s1-patient-tests\run-patient.ps1
```

Enter a dedicated, unused 10-digit phone number that you own or are authorized to use; confirm TEST. This creates a PENDING account, re-registers it to check password rotation, and tests validation, pending login and negative OTP requests. It does not intentionally send any SMS. Unknown-account request uses a number checked as absent in the local database. Run only on a dedicated local development environment without concurrent writes to the test account. The generated passwords are random and are not printed or stored in reports. The created PENDING account remains in the database.

## Real OTP (optional)

A fresh phone can be tested using `-SendOtp` on the first run. If you already ran without SMS, resume only the exact PENDING test account from the prior report:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\infrastructure\tests\shms-s1-patient-tests\run-patient.ps1 -SendOtp -ResumeAccountId YOUR_TEST_ACCOUNT_ID
```

Use the value `testAccountId` in report.json. Enter the same test phone. This explicitly re-registers the PENDING account, changes its password, and continues. PAT-001 and PAT-DB-001 will be SKIP on resume. If the account is ACTIVE, use a new dedicated phone; no active account will be overwritten by resume. A real OTP request may incur SMS fees. The immediate resend test expects a 429; a broken server limiter could send a second SMS. Enter the received OTP only at the local prompt; it is not written to reports. The runner tests one wrong OTP derived from the entered value, then the correct OTP, replay, active duplicate registration, login, /me and logout. No database updates/deletes are made directly. The test account remains after completion. Random passwords are not retained; use only disposable accounts, not real patient accounts.

Allow rate-limit windows to clear before reruns (registration/login share 10 requests/minute; OTP phone cooldown 60 seconds and hourly quota 5). No automatic retries. If OTP creation returns 500 inspect S1 logs for missing accountTokenVersion; do not share OTP or keys. The current suite stops dependent cases when prerequisites or DB integrity checks fail.

## Reports

`reports/<run-id>/report.json`, `report.csv` (API), `database.csv` (DB), `report.html`. Contains test account ID for explicit resume; no phone, passwords, token values, hashes, OTP, raw bodies or provider credentials. A report is generated even if preflight fails. Exit code 1 indicates failures or blocked required execution; expected SKIP in no-SMS mode is not a failure. OTP-004 (expiry) intentionally SKIP: separate timed test/fixture needed, so this suite cannot certify expiry, max attempts, hourly quotas or concurrency. No-SMS mode expects 11 API PASS, 8 SKIP and 2 DB PASS, 3 SKIP on fresh account. Real OTP fresh run expects 18 API PASS, 1 SKIP and 5 DB PASS if all implemented contracts hold.

Do not interpret SKIP as PASS. Verify the actual local reports before acceptance. No production endpoint is used.
