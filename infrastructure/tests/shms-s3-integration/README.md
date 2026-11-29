# SHMS S3 Clinical Integration Tests V1

Baseline: VanPho06/KLTN, main, d6bc2b47114dc536faa2997f31dbf2be23a7e4fe. The runner builds your current local source. 94 test IDs, see test-catalog.csv. All records and drug items are synthetic; this suite is not a clinical assessment or prescription recommendation.

## Windows / one command
Extract the entire shms-s3-integration folder into SHMS/infrastructure/tests. From SHMS root, with Docker Desktop running, Node >=24, pnpm and installed workspace dependencies:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\infrastructure\tests\shms-s3-integration\run-all.ps1
```

Default Docker image mongo:8.0 (override with `-MongoImage` using a trusted compatible Mongo image). Builds clinical-service and dependencies. Reuses S2 V2 Docker initialization/cleanup logic: randomized container name, replica set, loopback port; JSON inspection checks name + exact run label; waits for ping, replica initiation and primary. Uses ONLY fresh empty shms_clinical on the isolated replica set, never reads the operational .env. It does not start RabbitMQ or call S1/S2/S4 production services. Remove no production data. Never run the node script against a real database.

## Test strategy
HTTP requests reach real clinical routes, use cases, real HTTP context/catalog adapters, real MongoDB repositories, schemas and transactions. A mock loopback S2 returns synthetic identities, visit states, clinical authorization and diagnostic services. Tokens are synthetic and not real signed JWTs. A mock state transition to CLINICALLY_COMPLETED simulates upstream completion for amendment tests; does not test S2 consuming the event. Drug catalogue uses real S3 demo implementation with fictional items. Record and prescription/diagnostic scenarios use separate patient fixtures. Result projection tests call real event codec, ReceiveDiagnosticResultUseCase and Mongo repository directly; no broker. Result inbox indexes are prepared following the S3 command. Outbox rows are checked, not actual publication. Tests with failed prerequisites report SKIP; all others continue. There is no suppression of unexpected HTTP errors.

## Reports
`reports/<run-id>/report.csv` and `report.json`: ID, name, PASS/FAIL/SKIP, diagnostic detail and duration. Exit 1 for failure, skipped test, setup blocker or cleanup failure. Setup failures in PowerShell produce a BLOCKED report, and docker-mongo.log when available. If setup in Node fails, all unexecuted cases receive SKIP. Never interpret skipped tests as PASS. Report data uses synthetic fixtures; do not include real tokens or data when sharing.

## Scope
94 cases: HLT 3, CTX 9, NUR 9, REC 5, DRF 6, DX 4, OBS 6, ALT 5, SIG 7, AMD 4, HIS 3, RX 11, DIA 11, RES 8, CON 3. Includes write/read/version checks, replay and concurrency, pending draft/order signing blockers, signed snapshot preservation, prescription lifecycle, diagnostic order issuance and result projection. Not exhaustive endpoint coverage. AI journey, actual S1/S2/S4 integration, worker RabbitMQ ack/nack/quarantine/retry and publication, load/security testing, clinical validity, FE/E2E remain outside scope. Source reviewed; JS syntax/catalog dependency order and blocked initialization smoke verified. No actual clinical service, Docker, PowerShell or MongoDB execution in authoring environment. Run on your machine to obtain real results.
