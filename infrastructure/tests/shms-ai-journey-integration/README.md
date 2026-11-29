# SHMS AI Patient Journey – integration & benchmark V1

Reviewed GitHub commit `d6bc2b47114dc536faa2997f31dbf2be23a7e4fe`. No production code edits. Based on the previous 43-case Microservices Integration V2 runner (including RabbitMQ cookie readiness fix). Includes 85 cases: 43 regression + 42 new (13 ALG including one launcher, 7 CMP, 22 live Journey). All numbers refer to declared cases, not executed passes.

## Run (Windows PowerShell from repository root)

Extract directory `shms-ai-journey-integration` under `infrastructure/tests/`. Start Docker Desktop, ensure Node >=24, pnpm and installed workspace dependencies. Python 3.12 with OR-Tools (`requirements-optimization.txt`) is required for solver. The runner prefers the existing project `.venv/Scripts/python.exe`, otherwise `python` on PATH. It does not install packages or access production `.env`. For real same-day AI tests, start before 20:30 Vietnam time; later the harness may SKIP live Journey cases rather than substitute a timezone unsupported by the real implementation. No clock manipulation. Regression cases use the established fixture timezone fallback only.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\infrastructure\tests\shms-ai-journey-integration\run-all.ps1
```

Specify a different interpreter if needed:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\infrastructure\tests\shms-ai-journey-integration\run-all.ps1 -Python 'E:\KLTN\SHMS\infrastructure\ai-scheduling-service\.venv\Scripts\python.exe'
```

If the environment is missing OR-Tools (only then; existing project venv is reused):

```powershell
python -m venv .\infrastructure\ai-scheduling-service\.venv
.\infrastructure\ai-scheduling-service\.venv\Scripts\python.exe -m pip install -r .\infrastructure\ai-scheduling-service\requirements-optimization.txt
```

## Reports

`reports/<run-id>/report.csv`, `report.json`, `benchmark.csv`, `benchmark.json`, `solver-results.json`, `live-preview.json` and `live-execution.json` (the latter two only if corresponding API tests succeed), `logs/` for services and workers. Docker logs on setup failure. `report.csv` is the main PASS/FAIL/SKIP report; benchmark reports contain actual scenario/method statuses, schedules, independently recalculated metrics, OR-Tools version and comparison reports. Missing benchmark output indicates solver setup failure (ALG-000, see logs/solver.log). The benchmark uses actual `schedule_fcfs`, `optimize_journey`, `verify_solution` and `compare_reports` from repo; no simulated CP-SAT outputs. All scenario inputs are synthetic. `UNSCHEDULED` is greedy failure, not mathematical infeasibility. Never compare reduction percentages if a method has no complete solution. Weighted objective is `100*sum(journeyMinutes) + sum(stepStart-arrival)`, not a strict lexicographic objective. NonServiceMinutes includes waiting and result lag. Utilization measures new scheduled doctor/room minutes divided by offered doctor/room window minutes (does not include fixed work in numerator); not a real-world utilization estimate. Runtime is one execution per scenario, not a statistical performance study.

For solver-only tests without Docker, run from repository root (set a suitable report directory):

```powershell
.\infrastructure\ai-scheduling-service\.venv\Scripts\python.exe .\infrastructure\tests\shms-ai-journey-integration\solver-tests.py --root . --report .\infrastructure\tests\shms-ai-journey-integration\reports\solver-only
```

## Test boundary and safety

- Two new disposable labeled containers, isolated loopback ports, fresh JWT keys, service and HMAC keys; five separate DBs on new Replica Set. All setup runs in an isolated cwd without existing `.env`. Same original 8 workers plus S2 Journey Inbox and S3 Journey Outbox. Uses actual existing `create-journey-clinical-plan-indexes` command and S2 Journey inbox indexes. No removal of production data, no reset, no real SMS or payment.
- Original 8 login fixture accounts, plus two active practitioner directory records with no login accounts (synthetic staff only); extra approval/booking privilege for the synthetic assigned doctor, explicitly seeded so real combined permission gates can be exercised. The integration tests only create two future follow-up appointments, not clinical execution of the two follow-ups. Actual multi-patient pilot, continuous rolling replanning, live CLS steps, and resource-capacity >1 not covered by live path.
- Existing outpatient scenario is extended with Journey Request before starting exam, physician plan approval during exam, RabbitMQ delivery, primary completion, evidence, preview, proposal, stale-slot rejection, fresh Apply, replay and reconciliation. Changes to slot state use actual endpoints. No direct injection of visit/order/payment/proposal outcomes. CMP tests use synthetic evidence and actual compiled TypeScript functions (no DB writes).
- CMP-006 intentionally expects preservation of each 30-minute schedule window. Current inspected compiler calls `boundedWindows` -> `compactWindows`, merging adjacent slots despite strictSlotWindows; a FAIL is an actionable regression, not a harness error to suppress. Other live tests may still PASS if solver happens to select exact slot boundaries. AI-R03: actual unique index command exists; previous standard initializer did not run it. This runner runs it explicitly and checks actual index in PLN-004.
- All expected results are code-derived. Authenticated API, DB, RabbitMQ, Python and Windows runner have not been executed together by the author. Syntax, ID uniqueness, dependency ordering, blocked report and archive have been statically checked. No actual optimization percentages are claimed until execution.

## Coverage

43 existing integration regression cases; 13 ALG (launcher + 7 synthetic optimization scenarios + 5 invalid-scenario tests); 7 CMP (evidence compiler/Apply policy); 4 JRN (request/config); 6 PLN (plan and events); 4 PRF (proof); 2 OPT (preview/slot match); 6 APP (proposal/apply consistency). Test catalog lists all IDs. Previous 43 cases are repeated, not new unique cases. No live multi-patient orchestration, AI FastAPI, production fairness policy, predictive ML, Journey replan/recovery advice, browser or load-test certification.
