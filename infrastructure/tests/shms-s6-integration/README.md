# SHMS S6 – Billing integration tests V1

Reference: VanPho06/KLTN main, d6bc2b47114dc536faa2997f31dbf2be23a7e4fe. 96 test cases, 15 ID groups. This is an independent integration suite, not an end-to-end test against production services.

## Run on Windows

Extract `shms-s6-integration` to `E:\KLTN\SHMS\infrastructure\tests\`. Start Docker Desktop; dependencies must already be installed (`pnpm install`). From the SHMS root:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\infrastructure\tests\shms-s6-integration\run-all.ps1
```

Optional `-MongoImage mongo:8.0` (default). The script builds Billing and workspace dependencies, creates an isolated Docker container and a unique replica set, and starts local ephemeral mock/real HTTP servers. It uses the real S6 connection, index initializer, store, HTTP routes, application/domain code, event codec, outbox queue and S4 delivery adapter. It does not read the business MongoDB URI or connect to any actual IAM/Access/Diagnostics HTTP endpoint. No real payments, refunds or external banking calls. The runner checks exact replica name, database name, writable primary and empty database before inserting test data. Cleanup uses the exact container name and run label.

## Coverage

- HLT/IAM: liveness, storage/index guard, authorization, fail closed.
- PRI/CHG/EVT/IBX: price windows, integer VND/Decimal128, source idempotency, HMAC, charge intake and retry without partial writes. Diagnostic order event is decoded by the real shared codec; test harness maps it to SourceBatch as in Rabbit adapter, then calls receive/process directly.
- INV/PAY: binding, issue/cancel, search, partial and full counter payment, payment intents, reservations, expiry, replay, reference uniqueness and receipts.
- DSC/ADJ/REF: discount approval separation, debit/credit, refund limits, actual-receipt flags, approvals, failures and replay.
- CLS: full settlement only unlocks S4; rollback on non-payment settlement; no refund of settled diagnostic invoices, per current backend contract.
- CON/RPT: concurrent commands, ledger and charge-binding reconciliation, cash flow and outstanding balances.
- OBX: real MongoOutboxQueue and PublishOutboxUseCase; actual HTTP delivery adapter to MOCK S4; Rabbit delivery is stubbed, no broker. Test fixture adjusts retry timestamps and attempt count to exercise failed/dead/requeue paths without real waiting. Other targeted direct DB changes are expiry and reconciliation fault injection, strictly inside isolated DB.

## Results

`reports/<run-id>/report.csv` and `report.json`, plus `docker-mongo.log` on Docker bootstrap errors. PASS/FAIL/SKIP; nonzero exit on fail/skip/blocker. Test cases with failed dependencies are skipped. Independent cases continue. `test-catalog.csv` lists all IDs and dependencies. Send report.csv for analysis (report.json or docker-mongo.log for BLOCKED). Never commit reports or .env files.

## Verification limits

Syntax, unique IDs, ordered dependencies, missing-dependency BLOCKED report and ZIP integrity checked in authoring environment. Actual Docker/PowerShell/SHMS integration run has NOT been performed here. Existing `test:domain` suite, actual RabbitMQ workers and broker routing, S1/S2/S4 live integration, Gateway, load/security testing and frontend/E2E remain separate. Mock S4 acceptance is not proof of an actual S4 task being unlocked. S6 exposes `/health/live`, not a separate readiness route; HLT-002 asserts storage readiness directly.
