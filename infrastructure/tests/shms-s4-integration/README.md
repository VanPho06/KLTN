# SHMS S4 Diagnostics Integration Tests V1

Source reviewed: VanPho06/KLTN main, d6bc2b47114dc536faa2997f31dbf2be23a7e4fe. This runner targets current local compiled code, not a frozen copy of that commit.

## Run (Windows PowerShell)
Extract the `shms-s4-integration` folder into `SHMS/infrastructure/tests/`. From the SHMS root, with Docker Desktop running and workspace dependencies installed:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\infrastructure\tests\shms-s4-integration\run-all.ps1
```

The runner builds `@shms/diagnostics-service...` including dependencies, starts a new MongoDB 8.0 replica set container using a random name/label and a random loopback port, and runs 80 cases. `-MongoImage` can override the default image (use a trusted compatible MongoDB image). Existing SHMS services may remain running.

## Safety
The database name is `shms_diagnostics`, but its MongoDB instance is a newly created container. Before writing, the Node runner verifies the unique replica set name, writable primary, database name and empty database. It sets the MongoDB URI and all required mock upstream URLs/keys explicitly; it never uses the application's existing Mongo URI. No business data, live IAM, live S2, live S6, RabbitMQ or real patient data is needed. The PowerShell runner removes only its own container after verifying its exact name and unique run label. `docker-mongo.log` is captured on PowerShell startup errors when possible. A process interrupted forcibly may leave its own test container behind.

## Scope
Real HTTP app, adapters, use cases, native MongoDB repositories, storage initializer, GridFS, transactions, order/result event codecs. Mock S1 (authorization and staff verification), mock S2 (service/room directory). Billing confirmation is sent to the real internal S4 endpoint with a generated test service key, not from real S6. Order intake invokes the actual use case after real event encoding and HMAC verification. Result and ACK events are checked in MongoDB Outbox. For ACK tests only, an explicit test-fixture update simulates Outbox publication; it is not proof of RabbitMQ delivery or S3 consumption. The file upload fixture is a synthetic PDF-signature byte sequence, not a PDF rendering/clinical-document test. AI evidence tests check the read-only resource endpoint, not optimizer behavior. No claim of exhaustive security, load or inter-service coverage.

## Reports
`reports/<run-id>/report.csv` and `report.json`. 80 cases with dependencies listed in `test-catalog.csv`. PASS, FAIL or SKIP; dependency failures skip related cases, unrelated tests continue. Nonzero exit if any failed/skipped case or setup blocker. For startup failures before Node starts, inspect `report.json` and `docker-mongo.log` rather than interpreting an empty CSV as a successful run.

## Verification
Node syntax and catalogue IDs/dependency order checked; missing dependency smoke test produces 80 SKIP and nonzero exit. Actual Windows PowerShell/Docker/MongoDB/business execution is not yet verified in this environment. Existing S4 `test:domain` is separate and not included in the 80 integration cases.
