# SHMS S1 OTP regression
Local development only. Node 22+, existing S1 dependencies, running Gateway :3000 and S1 :3001. Run from SHMS root. Requires loopback MongoDB URI from S1 .env or environment, and matching database from /health/ready. No new package required. MongoDB queries are read-only; registration/activation and SMS requests use real APIs. Never use production or someone else's number. No credential/phone/OTP/hash/URI is written into reports. Test accounts remain in database; do not reuse ACTIVE accounts. Generated passwords are intentionally not retained. Use a dedicated test number and input received OTP only locally.

PowerShell (Windows):

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\infrastructure\tests\shms-s1-otp-regression\run-regression.ps1 -Scenario Expiry
```

Scenarios:
- Expiry: one real SMS, waits until expiry + 3 seconds; OTP-004. A TTL-deleted challenge is acceptable because the expired code must fail and account remain PENDING.
- Attempts: one real SMS, five wrong attempts then correct; OTP-019. Account must remain PENDING.
- Version: two real SMS, re-register between challenges; OTP-012, OTP-014, OTP-013 and OTP-021. New OTP is verified twice concurrently. Success activates account. The rollback observation is final state, not a trace of transaction internals.
- Resend: two real SMS without registering again between them, check old invalidatedAt and old OTP rejection, verify latest; OTP-017, OTP-018. If old OTP unexpectedly succeeds, account may become ACTIVE and runner stops. This intentionally exposes BR-IAM-06 bugs.

Each fresh run checks PAT-DB-001. Each scenario additionally checks OTP-DB-004 (deliveryStatus SENT for all successful requests; can FAIL on current implementation). Reports only include selected tests, not other scenarios. A setup blocker yields SKIP for dependent tests, not PASS. API request failures are reported in setup and blocker. A successful registration or OTP can remain persisted even when runner stops.

Reuse exact PENDING account by specifying its ID from report.json; type the same dedicated phone when prompted:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\infrastructure\tests\shms-s1-otp-regression\run-regression.ps1 -Scenario Attempts -ResumeAccountId "ACCOUNT_ID"
```

Use Expiry -> Attempts -> Version on one dedicated phone if all prior scenarios leave it PENDING; Resend requires another unused dedicated phone or a different existing dedicated PENDING account. Allow at least 60s cooldown between independent runs, and respect the backend 5/hour limit. The runner automatically waits 65 seconds between its own requests; it does not retry failed requests or bypass rate limits. If SMS is not received, blank input aborts. Real messages may incur charges. Up to six SMS for the four scenarios, excluding failed calls/re-runs. No simulated delivery failure, missing-version fixture, concurrent issuance, or OTP-provider mock in this version. User-entered codes must be copied accurately. No direct edits to OTP expiry or counters.

Reports: reports/<run-id>/report.json and report.csv. JSON includes setup, blockers and final account state. Exit 1 on failure, blocking error or unexpected skip. A delivery state FAIL may coexist with other PASS results; do not treat it as full acceptance. JavaScript syntax and offline report generation checked; actual SHMS/Windows/SMS execution must be verified locally.
