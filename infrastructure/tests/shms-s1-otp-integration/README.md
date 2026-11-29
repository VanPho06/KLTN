# SHMS S1 OTP integration tests (one run)

Extract the folder under `infrastructure/tests/`. From SHMS root:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\infrastructure\tests\shms-s1-otp-integration\run-all.ps1
```

Requirements: Node 22+, pnpm dependencies installed, MongoDB local writable replica set. S1 build is run automatically. No live API, Gateway, RabbitMQ or SMS is needed. The script reads `MONGODB_URI` from `services/identity-patient-service/.env`, or `SHMS_TEST_MONGO_URI` from the environment. Only a single localhost/127.0.0.1 host URI is accepted. The database is explicitly overridden with a new random `shms_s1_otp_test_*` name. The configured S1 database is not used. The generated database is removed at the end if initialization completed; incomplete initialization may retain an isolated database. No application data is deleted. Uses mock SMS and random test HMAC key. No real phone numbers, no OTP input, no waiting for 5-minute expiry or cooldown. Fixture mutations (expiry, invalidation, legacy missing field) are ONLY in the isolated database. No code changes to S1 required.

Runs 16 integration checks against locally built Use Cases, repositories and actual MongoDB. HTTP response mapping, Rate Limiter and actual SMS delivery are not exercised. Tests cover OTP-015,016,020,022 and rerun prior OTP regression scenarios. Each case uses a fresh synthetic phone number. The concurrent publication case checks two sender calls overlap, at least one publication succeeds and exactly one usable challenge remains, which can activate the account. The rollback check verifies final state, not instrumentation of internal transaction steps.

Reports: `reports/<run-id>/report.json`, `report.csv`. PASS/FAIL/SKIP per case. Nonzero exit on FAIL/SKIP. Errors are deliberately sanitized; no codes, passwords, HMAC keys, MongoDB URI or phone numbers in reports. If local code still logs OTP, those are synthetic test-only codes; remove OTP logging in production code. If build fails, no tests are run. Run sequentially; no extra dependencies.
