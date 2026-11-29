# SHMS S2 – Automated integration tests (V2)

Reference: VanPho06/KLTN, main commit `d6bc2b47114dc536faa2997f31dbf2be23a7e4fe`.

## Run on Windows PowerShell

Extract the `shms-s2-integration` directory into `SHMS/infrastructure/tests/`. From the SHMS root:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\infrastructure\tests\shms-s2-integration\run-all.ps1
```

Requires Node >=24, pnpm, installed workspace dependencies, a working Docker Desktop Linux engine. Default image: `mongo:8.0` (Docker pulls it if absent). To match an already installed MongoDB version, append `-MongoImage mongo:7.0` (or another compatible official MongoDB image with mongosh). No production `.env`, S1 token, SMS, RabbitMQ, API Gateway, running S2 process, or live S1 database required.

## Isolation

The script builds Access Service and its workspace dependencies, then creates an isolated single-member MongoDB replica set in a uniquely named Docker container. Docker assigns a loopback host port. Database name remains `shms_access` because the production repositories enforce it. No host volume or network is shared with the running service. Node checks the randomly generated replica set name, primary state and empty database before writing. Production source is not changed. The PowerShell finally block removes only the labeled container and its anonymous volumes. If interrupted forcibly, inspect Docker containers for `shms-s2-test-...`; remove only the specific test container after checking the label. Never run `docker system prune` to clean this test.

The test composes selected actual S2 HTTP routers, use cases, Mongo repositories, schema indexes and storage initializers. IAM HTTP adapters call a local mock S1 contract, not the live S1. Mock JWT-looking strings are not real JWTs and do not test S1 authentication/RBAC. Mock responses are limited to synthetic identities. Dates use tomorrow in Asia/Ho_Chi_Minh so slots remain bookable; reception/queue use their existing injectable clocks to simulate that service day. The operating system and MongoDB clocks are not changed. The test does not execute worker event consumption or full bootstrap of S2; AI, journey optimization and clinical diagnostic catalog are excluded.

## Reports

`reports/<run-id>/report.csv` and `report.json` contain ID, title, status, detail, and duration. `PASS` means assertions passed, `FAIL` means an assertion or unexpected error, `SKIP` means setup or prerequisite test did not pass. A blocked build/Docker launch produces a setup report instead. Process exit code is nonzero if a test failed or skipped, or cleanup failed. Send the CSV (and JSON for setup errors). Do not treat a SKIP as a PASS. The first test in a dependency chain can reveal the root cause; skipped downstream tests are not evidence of a backend defect.

## Coverage (96 cases)

- Health/IAM: 8
- Facility: 4
- Department/specialty/room: 15
- Service catalog: 6
- Doctor schedule: 10
- Appointment slots: 7
- Appointment, cancellation, rescheduling: 13
- Reception: 4
- Visit: 3
- Queue: 12
- Patient portal: 7
- Clinical context: 4
- Concurrency/capacity consistency: 3

The included `test-catalog.csv` lists the exact tests. Cases cover positive/negative HTTP responses and selected database invariants; they are not exhaustive. Full S1↔S2 authentication contracts, Gateway routing, live service keys, event inbox/outbox, S3 workflows, AI Method A/D, performance/load and UI E2E need later verification.

## Verification before delivery

JavaScript syntax checked with `node --check`; 96 unique test IDs and topological dependency ordering verified. Setup failure path produced 96 SKIP rows and a nonzero exit code. Docker, PowerShell, the user workspace and MongoDB are not available in the authoring runtime, so the actual build, PS launcher and integration scenarios have not been executed there. Expected results are based on reviewed source, not observed PASS results.

## V2 launcher fix

Explicit IPv4/direct mongosh connections, retry-safe replica initialization, positive ping/primary markers, host socket check, and JSON Docker inspect with exact run-label ownership verification (avoids Windows PowerShell Go-template quoting). Setup errors record docker-mongo.log when the owned container is available. No changes to the 96 tests. PowerShell/Docker execution still requires the local Windows environment.
