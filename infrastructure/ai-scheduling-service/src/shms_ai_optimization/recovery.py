"""Bài 16: read-only diagnosis for failed rolling replans (synthetic research only).

The uncapped solution is diagnostic evidence only: it MUST NOT be applied,
booked, or used to silently relax the fairness policy.
"""
from __future__ import annotations

from collections import defaultdict
from typing import Any, Callable

from shms_ai_optimization.journey import validate_scenario


def diagnose_residual_failure(
    scenario: dict[str, Any], current_plan: dict[str, Any],
    frozen: dict[tuple[str, str], dict[str, Any]], now: int,
    *, fairness_cap_minutes: int, solver_fn: Callable[..., dict[str, Any]],
    probe_max_seconds: float = 3.0,
) -> dict[str, Any]:
    """Preserve the exact failed snapshot and probe it WITHOUT the fairness cap.

    A feasible uncapped witness + a proven INFEASIBLE capped solve establishes
    that the fairness cap contributes to infeasibility in this exact snapshot.
    It does not identify a unique patient, nor an approved recovery policy.
    """
    parsed = validate_scenario(scenario)
    if type(now) is not int or not 0 <= now <= parsed['horizonMinutes']:
        raise ValueError('Invalid event time')
    if type(fairness_cap_minutes) is not int or fairness_cap_minutes < 0:
        raise ValueError('Invalid fairness cap')
    if not 0.1 <= float(probe_max_seconds) <= 120:
        raise ValueError('Invalid diagnostic solver timeout')

    known = {(p['id'], s['id']): (p, s) for p in parsed['patients'] for s in p['steps']}
    if not set(frozen).issubset(known):
        raise ValueError('Unknown frozen step')
    occupied = defaultdict(list)
    frozen_rows = []
    for (pid, sid), row in sorted(frozen.items()):
        p, step = known[(pid, sid)]
        data = {'patientId': pid, 'stepId': sid, 'startMinute': row['startMinute'],
                'knownEndMinute': row['knownEndMinute'], 'resourceId': row['resourceId'],
                'requiredResourceIds': list(step.get('requiredResourceIds', []))}
        frozen_rows.append(data)
        if row['startMinute'] <= now < row['knownEndMinute']:
            for rid in [row['resourceId'], *step.get('requiredResourceIds', [])]:
                occupied[rid].append({'patientId': pid, 'stepId': sid,
                                      'knownEndMinute': row['knownEndMinute']})
    pending_rows = []
    for patient in parsed['patients']:
        pid, arrival = patient['id'], patient['arriveAtMinute']
        already_started = any(key[0] == pid for key in frozen)
        for step in patient['steps']:
            if (pid, step['id']) not in frozen:
                pending_rows.append({'patientId': pid, 'stepId': step['id'],
                                     'serviceCode': step['serviceCode'],
                                     'durationMinutesPlanned': step['durationMinutes'],
                                     'allowedResourceIds': list(step['allowedResourceIds']),
                                     'requiredResourceIds': list(step.get('requiredResourceIds', [])),
                                     'dependsOn': list(step.get('dependsOn', [])),
                                     'patientAlreadyStarted': already_started,
                                     'firstServiceDeadlineMinuteIfUnstarted':
                                     arrival + fairness_cap_minutes if not already_started else None})

    uncapped = solver_fn(scenario, current_plan, frozen, now,
                         max_seconds=probe_max_seconds,
                         max_initial_wait_minutes=None)
    status = uncapped.get('status', 'UNKNOWN')
    diagnostic = {
        'atMinute': now, 'fairnessCapMinutes': fairness_cap_minutes,
        'frozenStartedSteps': frozen_rows, 'pendingSteps': pending_rows,
        'occupiedResourcesNow': dict(sorted(occupied.items())),
        'uncappedProbe': {'status': status, 'reason': uncapped.get('reason'),
                          'maxSeconds': probe_max_seconds},
        'syntheticDemoOnly': True, 'productionReady': False,
        'neverAutomaticallyApplyUncappedSchedule': True,
    }
    if status in ('OPTIMAL', 'FEASIBLE'):
        patient_wait = [{'patientId': r['patientId'], 'initialWaitMinutes': r['initialWaitMinutes']}
                        for r in uncapped['patientMetrics']]
        violations = [r for r in patient_wait if r['initialWaitMinutes'] > fairness_cap_minutes]
        diagnostic['uncappedProbe'].update({
            'witnessMaxInitialWaitMinutes': max(r['initialWaitMinutes'] for r in patient_wait),
            'witnessPatientsOverFairnessCap': violations,
        })
        diagnostic['interpretation'] = (
            'Capped residual was proven INFEASIBLE, while the SAME frozen snapshot is '
            'FEASIBLE without fairness: the fairness cap is a necessary restriction '
            'in this residual snapshot. Uncapped witness is NOT a permitted schedule.'
        )
    elif status == 'INFEASIBLE':
        diagnostic['interpretation'] = (
            'The identical frozen snapshot is INFEASIBLE even WITHOUT fairness; '
            'another constraint or previously committed decision is blocking recovery.'
        )
    else:
        diagnostic['interpretation'] = (
            'Uncapped probe found no schedule within its limit; cause NOT established '
            '(UNKNOWN is not proof of infeasibility).'
        )
    return diagnostic
