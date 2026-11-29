# SHMS Microservices Integration Tests — V2

Baseline source reviewed: `VanPho06/KLTN`, main, `d6bc2b47114dc536faa2997f31dbf2be23a7e4fe`.

## Run (Windows PowerShell)

Extract the folder `shms-microservices-integration` into `E:\KLTN\SHMS\infrastructure\tests`. From the repository root, with dependencies already installed, Node.js 24+, pnpm and Docker Desktop running:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\infrastructure\tests\shms-microservices-integration\run-all.ps1
```

The optional parameters are `-MongoImage 'mongo:8.0'` and `-RabbitImage 'rabbitmq:4-management'` (defaults). Docker may pull these images if missing. Do not point this test at a live database. No production `.env` files or live keys are required.

## V2: RabbitMQ startup fix

The readiness loop first checks for a nonempty cookie readable by `rabbitmq` without starting Erlang. It then runs `rabbitmq-diagnostics` explicitly as `rabbitmq` with the broker home directory. This avoids a root CLI racing the server to create the Erlang cookie. No cookie permissions are weakened, no production broker is touched, and all 43 scenarios are unchanged. On failure, see `docker-rabbit.log` and `docker-rabbit-state.json` (and cookie file metadata if the container is still running). Windows PowerShell/Docker execution must still be verified locally.

## Scope

43 integration cases across 15 ID groups. Real S1, S2, S3, S4, S6 HTTP entrypoints, gateway, 8 real workers, native MongoDB transactions and RabbitMQ transports. The runner creates two independent, newly labeled Docker containers: one MongoDB replica set containing the five expected logical service databases, and one RabbitMQ broker. All host ports are loopback-only; application ports are chosen separately. The runner starts the built entrypoints directly (no shell and no `pnpm dev`), with generated keys and a clean runtime working directory. S4 Inbox is intentionally started after the first order has been published; it is then stopped and restarted during replay testing.

Fixture seeding creates only two facilities, eight accounts (seven staff plus one patient), roles/assignments, a patient profile and the doctor's department/specialty binding. Active accounts are seeded to avoid real OTP/SMS; their JWTs come from actual S1 login via the gateway. No actual visit, appointment, queue, record, diagnostic order, result, invoice or payment is injected. No real money is moved. All payments are simulated cashier confirmations. Fixture timezone normally Asia/Ho_Chi_Minh, with UTC/Honolulu fallback if the local day is too late to generate same-day slots; the selected timezone is recorded in report.json. S2's existing Journey Apply index initializer is invoked solely to satisfy the real server startup guard, not to test AI.

The scenarios cover authorization, facility scoping, catalog/price setup, patient booking, check-in, exam fees, nursing, queue, clinical record, diagnostic order fan-out to S4 and S6, delayed worker startup/restart, signed event replay, invalid HMAC quarantine, payment gating and partial/full CLS payment, actual S6 → S4 HTTP delivery, S4 → S3 result and acknowledgement events, amendment, clinical signing, real S3 → S2 completion and cross-database reconciliation. The duplicate-event tests use actual RabbitMQ, not mocked PUBLISHED state. A fresh event ID with unchanged diagnostic snapshot serves as a FIFO marker for both consumers; the clinical replay checks the actual worker's replay result.

This is one integrated outpatient scenario and selected negative paths, not exhaustive E2E, performance, security, every worker failure mode, AI Journey or frontend coverage. SMS, payment providers and AI solvers are intentionally not invoked. The AI journey inbox/outbox workers are not started. No external production services are used by the scenarios.

## Safety and reports

- The Node runner verifies the exact generated replica set name and that all five databases are empty **before** fixture writes. Service process environments contain test credentials, not the user's production environment. Dummy SMS credentials are only needed to construct S1 and no SMS endpoint is called.
- Docker containers have unique names and `shms.test.run` labels; cleanup inspects JSON and removes only the exact owned container IDs and anonymous volumes. Application subprocesses are tracked individually. Normal completion stops the processes, closes the test clients and removes the runtime PEM files. Abrupt interruption/hard-kill can leave test containers or a runtime directory; inspect exact names/labels before removing, never run global prune or reset existing databases.
- Outputs: `reports/<run-id>/report.csv`, `report.json`, `logs/<process>.log`; Docker logs on appropriate startup/cleanup errors. Test report excludes raw tokens, passwords and keys. Logs are local synthetic fixture logs; review before sharing. Never commit `reports/`.
- PASS / FAIL / SKIP are distinct. A failed setup produces BLOCKED and SKIP for all cases. Dependencies are explicit; independent cases continue after a test failure. Exit 0 requires all 43 PASS and normal cleanup. Nonzero means review the report. A process-start timeout has a stage and corresponding per-process log. If blocked, send report.json and the specific failed process log (after reviewing secrets).
- Tested in authoring environment: JS syntax, case IDs/dependencies, archive, setup-failure report. Not yet executed against the real local SHMS stack or PowerShell/Docker. The first local run is the actual integration verification. Do not infer 43 PASS until report says so.
