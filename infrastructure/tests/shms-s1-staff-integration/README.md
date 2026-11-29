# SHMS S1 – Staff / RBAC / internal authorization integration tests

Reference source: VanPho06/KLTN commit 095770153bff0d3c7254e6390b22e504e20f4564. The runner builds and executes the current LOCAL source, not that remote snapshot.

## Run (Windows PowerShell)

Extract `shms-s1-staff-integration` to `SHMS/infrastructure/tests/`.

From the SHMS root:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\infrastructure\tests\shms-s1-staff-integration\run-all.ps1
```

Requirements: Node >= 22, pnpm dependencies installed, local MongoDB writable replica set, S1 `.env` with MONGODB_URI. Optional `SHMS_TEST_MONGO_URI` can point to a dedicated local test Mongo replica set. No real user, phone, SMS provider or gateway is needed. No production credentials other than the local Mongo connection string are read; test JWT keys and mock SMS secret are generated independently in memory. The runner uses an ephemeral loopback HTTP server. Do not set the test URI to a tunnel to a production Mongo instance.

## Scope (72 cases)

- RBAC-001..015: role catalog, actual permission enforcement, facility/department, invalid and expired grants.
- STF-001..014: staff creation, validation, duplicate constraints, rollback, concurrent duplicate creation and audit. Staff creation currently does not assign roles; assignments for authorization fixtures are seeded in the isolated DB.
- READ-001..012: actual staff list/detail routes, search, filters, paging, field allowlist, isolation.
- ACT-001..015: staff activation with mock SMS, actual activation router/limits for HTTP cases, direct use cases without cooldown for controlled lifecycle cases. Staff activation differs from patient registration: existing implementation invalidates the old challenge during prepare, even if subsequent SMS fails. This suite does not impose the patient resend failure policy on staff. 
- INT-001..016: actual S2/S4/S6 authorization and S4 staff verification routers, S3 negative auth cases, real signed JWTs and ephemeral shared keys. S3 positive job-type verification is NOT covered because MongoClinicalDoctorRepository checks the literal database name `shms_identity_patient`. The test runner deliberately does not bypass that guard or write to the application database. Other internal routes (e.g., S2 scheduling, patient portal) and API gateway wiring are outside this suite. No role create/assign/revoke API is claimed; permission registry entries alone do not implement those routes.

The runner mounts the production route registration functions for the selected public endpoints, rather than booting the complete S1 app. Staff-create HTTP tests use the actual rate-limit library and 10/min settings in a dedicated bucket; full-app shared quotas, origin guard outside selected routes, gateway routing and full HTTP login are not re-tested. Staff credential verification is tested at use-case level. Test fixture indexes include the required unique partial string email index; this is not a test of production index provisioning.

## Isolation and reporting

New database `shms_s1_staff_test_<timestamp>_<random>` on localhost / 127.0.0.1, never the configured business database name. Only after the runner verifies the empty generated database and model connections is it marked as owned. The runner creates fixture collections/indexes, executes tests, then drops only this generated database. If cleanup fails, the name and status appear in the report. No existing business records or indexes are modified. Avoid running on a live production host. All fixture phone numbers are synthetic and are only passed to a mock sender. Application logging is suppressed within the runner to avoid printing test OTPs. Test reports contain safe error labels, not secrets, OTPs, phones or password hashes.

`reports/<run-id>/report.csv` and `report.json` contain per-case outcomes. If the S1 build fails, PowerShell stops before launching the JS runner; send the build error. If JS setup fails, reports record SKIP and blocker. An individual failed case does not stop subsequent cases. Exit code 1 indicates a fail, skip or cleanup error.

## Known hypotheses (do not change expected results)

At the reference commit `mongo-role-catalog.repository.ts` projects `permissionCodes` but maps `permissionsCode`; RBAC-001/002 may fail. `request-staff-activation.use-case.ts` has a commented `limits.consumeRequest` invocation; ACT-014 expects 429 for immediate resend and may fail. The suite uses independent fixtures and preserves these expectations. Remove OTP debug logging from application code before deployment; suppressing it in tests does not fix production logs.

The delivered script was syntax checked, not executed against your local MongoDB or compiled source. `report.csv` is the evidence of the actual run.

## V2 diagnostic update

All 72 IDs retained. STF-011 now distinguishes conflict translation from partial data rollback, using safe error metadata only. ACT-008 uses MongoDB server time and checks fixture persistence, native expiry predicate, repository read and final account/OTP state. RBAC-002 checks the entire expected permission set. No production DB writes or real SMS. Re-run run-all.ps1 after correcting the role projection.
