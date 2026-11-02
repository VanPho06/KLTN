"""Research-only, deterministic per-step FCFS greedy baseline for SHMS journey scenarios.

FCFS: at each integer minute, consider steps that are ready (arrival plus all
precedence result gates), ordered by ready time, patient arrival/order, step order.
Pick first currently available eligible primary resource and required resources.
No look-ahead or rescheduling. Not a clinical rule or a global optimizer.
"""
from __future__ import annotations

from collections import defaultdict
from typing import Any

from shms_ai_optimization.journey import validate_scenario, verify_solution


def _fits_window(windows: list[tuple[int, int]], start: int, end: int) -> bool:
    return any(lo <= start and end <= hi for lo, hi in windows)


def _free(booked: list[tuple[int, int]], start: int, end: int) -> bool:
    return all(end <= old_start or old_end <= start for old_start, old_end in booked)


def schedule_fcfs(scenario: dict[str, Any]) -> dict[str, Any]:
    """Construct a feasible greedy baseline or return UNSCHEDULED (not INFEASIBLE)."""
    parsed = validate_scenario(scenario)
    resource_map = parsed['resources']
    # Both FCFS and CP-SAT must honor the SAME existing resource occupancy.
    busy_resources: dict[str, list[tuple[int, int]]] = defaultdict(list)
    for rid, resource in resource_map.items():
        busy_resources[rid].extend(resource['busyIntervals'])
    busy_patients: dict[str, list[tuple[int, int]]] = defaultdict(list)
    appointments: dict[tuple[str, str], dict] = {}
    steps = []
    for pidx, patient in enumerate(parsed['patients']):
        for sidx, step in enumerate(patient['steps']):
            steps.append((pidx, sidx, patient, step))

    for minute in range(parsed['horizonMinutes']):
        eligible = []
        for pidx, sidx, patient, step in steps:
            pid, sid = patient['id'], step['id']
            if (pid, sid) in appointments:
                continue
            ready_at = patient['arriveAtMinute']
            for dep in step.get('dependsOn', []):
                previous = appointments.get((pid, dep))
                if previous is None:
                    ready_at = None
                    break
                previous_spec = next(s for s in patient['steps'] if s['id'] == dep)
                ready_at = max(ready_at, previous['endMinute'] + previous_spec.get('resultLagMinutes', 0))
            if ready_at is not None and ready_at <= minute:
                eligible.append((ready_at, patient['arriveAtMinute'], pidx, sidx, patient, step))
        eligible.sort(key=lambda x: x[:4])
        for _, _, _, _, patient, step in eligible:
            pid = patient['id']
            duration = step['durationMinutes']
            end = minute + duration
            if end > parsed['horizonMinutes'] or not _free(busy_patients[pid], minute, end):
                continue
            if 'resourceBundles' in step:
                bundle = next((b for b in step['resourceBundles']
                               if all(_fits_window(resource_map[r]['windows'], minute, end) and
                                      _free(busy_resources[r], minute, end)
                                      for r in b['resourceIds'])), None)
                if bundle is None:
                    continue
                selected = next(r for r in bundle['resourceIds']
                                if resource_map[r]['kind'] == 'DOCTOR')
                reserved = list(bundle['resourceIds'])
                fixed = []
            else:
                fixed = step.get('requiredResourceIds', [])
                if not all(_fits_window(resource_map[rid]['windows'], minute, end) and
                           _free(busy_resources[rid], minute, end) for rid in fixed):
                    continue
                selected = next((rid for rid in step['allowedResourceIds']
                                 if _fits_window(resource_map[rid]['windows'], minute, end)
                                 and _free(busy_resources[rid], minute, end)), None)
                if selected is None:
                    continue
                reserved = [selected, *fixed]
                bundle = None
            entry = {'patientId': pid, 'stepId': step['id'], 'serviceCode': step['serviceCode'],
                     'resourceId': selected, 'startMinute': minute, 'endMinute': end,
                     'durationMinutes': duration, 'requiredResourceIds': list(fixed),
                     'resultLagMinutes': step.get('resultLagMinutes', 0)}
            if bundle is not None:
                entry['resourceBundleId'] = bundle['id']
                entry['resourceIds'] = reserved
            appointments[(pid, step['id'])] = entry
            busy_patients[pid].append((minute, end))
            for rid in reserved:
                busy_resources[rid].append((minute, end))
        if len(appointments) == len(steps):
            break

    if len(appointments) != len(steps):
        missing = [{'patientId': p['id'], 'stepId': s['id']}
                   for _, _, p, s in steps if (p['id'], s['id']) not in appointments]
        return {'scenarioId': parsed['scenarioId'], 'status': 'UNSCHEDULED',
                'reason': 'Greedy FCFS could not allocate every step within the horizon; '
                          'this does NOT prove infeasibility',
                'scheduledSteps': len(appointments), 'totalSteps': len(steps),
                'unscheduledSteps': missing, 'syntheticDemoOnly': True, 'productionReady': False}

    ordered = sorted(appointments.values(), key=lambda x: (x['startMinute'], x['patientId'], x['stepId']))
    patient_metrics = []
    total_starts = 0
    for patient in parsed['patients']:
        pid = patient['id']
        arr = patient['arriveAtMinute']
        evts = [appointments[(pid, step['id'])] for step in patient['steps']]
        finish = max(e['endMinute'] for e in evts)
        first = min(e['startMinute'] for e in evts)
        total_starts += sum(e['startMinute']-arr for e in evts)
        patient_metrics.append({
            'patientId': pid, 'arriveAtMinute': arr, 'firstServiceMinute': first,
            'finishMinute': finish, 'journeyMinutes': finish - arr,
            'initialWaitMinutes': first - arr,
            'nonServiceMinutes': finish-arr-sum(e['durationMinutes'] for e in evts)
        })
    total_journey = sum(x['journeyMinutes'] for x in patient_metrics)
    result = {
        'scenarioId': parsed['scenarioId'], 'anchorLocal': parsed['anchorLocal'],
        'status': 'FEASIBLE', 'method': 'greedy_fcfs_step_ready',
        'objectiveValue': 100*total_journey + total_starts,
        'numPatients': len(parsed['patients']), 'numSteps': len(ordered),
        'schedule': ordered, 'patientMetrics': patient_metrics,
        'summary': {
            'meanJourneyMinutes': round(total_journey/len(patient_metrics), 2),
            'totalJourneyMinutes': total_journey,
            'meanInitialWaitMinutes': round(sum(x['initialWaitMinutes'] for x in patient_metrics)/len(patient_metrics), 2),
            'makespanMinute': max(e['endMinute'] for e in ordered),
            'maxInitialWaitMinutes': max(x['initialWaitMinutes'] for x in patient_metrics),
            'maxJourneyMinutes': max(x['journeyMinutes'] for x in patient_metrics),
            'totalNonServiceMinutes': sum(x['nonServiceMinutes'] for x in patient_metrics)
        },
        'syntheticDemoOnly': True, 'productionReady': False,
        'note': 'Greedy FCFS per ready step, not an optimality claim; no SHMS writes.'
    }
    verify_solution(scenario, result)
    return result


def compare_reports(scenario: dict[str, Any], cp: dict, fcfs: dict) -> dict:
    """Compare both on the exact same valid scenario and objective, without modifying reports."""
    expected = validate_scenario(scenario)
    if cp.get('scenarioId') != expected['scenarioId'] or fcfs.get('scenarioId') != expected['scenarioId']:
        raise ValueError('Different scenarioId: comparison refused')
    if cp.get('status') not in ('OPTIMAL', 'FEASIBLE'):
        raise ValueError('CP-SAT solution not available for comparison')
    if fcfs.get('status') != 'FEASIBLE':
        return {'scenarioId': expected['scenarioId'], 'comparable': False,
                'reason': 'FCFS could not find a complete feasible schedule; this does NOT prove infeasibility',
                'cpSatStatus': cp.get('status'), 'fcfsStatus': fcfs.get('status'),
                'syntheticDemoOnly': True, 'productionReady': False}
    verify_solution(scenario, cp)
    verify_solution(scenario, fcfs)
    arrivals = {p['id']: p['arriveAtMinute'] for p in expected['patients']}

    def verify_report_stats(report: dict, name: str) -> None:
        by_patient = defaultdict(list)
        for step in report['schedule']:
            by_patient[step['patientId']].append(step)
        recorded = {r['patientId']: r for r in report['patientMetrics']}
        if set(recorded) != set(arrivals) or len(report['patientMetrics']) != len(arrivals):
            raise ValueError(f'{name} has incomplete patient metrics')
        for pid, arrival in arrivals.items():
            events = by_patient[pid]
            first = min(e['startMinute'] for e in events)
            finish = max(e['endMinute'] for e in events)
            expected_metrics = {
                'arriveAtMinute': arrival, 'firstServiceMinute': first, 'finishMinute': finish,
                'journeyMinutes': finish-arrival, 'initialWaitMinutes': first-arrival,
                'nonServiceMinutes': finish-arrival-sum(e['durationMinutes'] for e in events)
            }
            if any(recorded[pid].get(k) != v for k, v in expected_metrics.items()):
                raise ValueError(f'{name}: incorrect reported patient metrics for {pid}')

    for name, report in (('CP-SAT', cp), ('FCFS', fcfs)):
        verify_report_stats(report, name)

    def recalc_objective(report: dict) -> int:
        total_j = sum(x['journeyMinutes'] for x in report['patientMetrics'])
        tie_term = sum(s['startMinute']-arrivals[s['patientId']] for s in report['schedule'])
        return 100*total_j + tie_term

    for name, report in (('CP-SAT', cp), ('FCFS', fcfs)):
        if abs(report['objectiveValue'] - recalc_objective(report)) > 1e-6:
            raise ValueError(f'{name} objective differs from the Bài 9 objective')

    def values(report: dict) -> dict:
        metric = report['patientMetrics']
        total = sum(x['journeyMinutes'] for x in metric)
        return {
            'totalJourneyMinutes': total,
            'meanJourneyMinutes': round(total/len(metric), 4),
            'meanInitialWaitMinutes': round(sum(x['initialWaitMinutes'] for x in metric)/len(metric), 4),
            'maxInitialWaitMinutes': max(x['initialWaitMinutes'] for x in metric),
            'maxJourneyMinutes': max(x['journeyMinutes'] for x in metric),
            'totalNonServiceMinutes': sum(x['nonServiceMinutes'] for x in metric),
            'makespanMinute': max(x['endMinute'] for x in report['schedule']),
            'objectiveValue': report['objectiveValue']
        }

    a, b = values(cp), values(fcfs)
    return {
        'scenarioId': expected['scenarioId'], 'comparable': True,
        'cpSatStatus': cp['status'], 'fcfsStatus': fcfs['status'],
        'baselinePolicy': 'greedy_fcfs_step_ready',
        'objectiveDefinition': '100 * sum(patient.finish - patient.arrival) + sum(step.start - patient.arrival)',
        'cpSat': a, 'fcfs': b,
        'improvementsFcfsMinusCpSat': {k: round(b[k]-a[k], 4) for k in a},
        'totalJourneyReductionPercent': round(100*(b['totalJourneyMinutes']-a['totalJourneyMinutes'])/b['totalJourneyMinutes'], 2)
            if b['totalJourneyMinutes'] else None,
        'caveats': [
            'Both use the same synthetic scenario, duration assumptions, resource windows and precedence gates.',
            'Greedy FCFS is a single deterministic baseline, not a globally optimal comparator.',
            'Makespan and fairness are measured, not directly optimized by the Bài 9 objective.',
            'These scenarios alone cannot establish general clinical or operational benefit.'
        ],
        'syntheticDemoOnly': True, 'productionReady': False
    }
