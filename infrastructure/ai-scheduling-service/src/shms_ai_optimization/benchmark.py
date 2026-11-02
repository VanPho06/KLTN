"""Synthetic multi-load comparison of CP-SAT and greedy step-ready FCFS.

Research-only, no SHMS I/O, no trained-model coupling. Compatible with Bài 9/10.
"""
from __future__ import annotations

from hashlib import sha256
import json
from math import ceil
import random
from statistics import mean
from time import perf_counter
from typing import Any

from shms_ai_optimization.fcfs import compare_reports, schedule_fcfs
from shms_ai_optimization.journey import optimize_journey, validate_scenario, verify_solution

ANCHOR_LOCAL = '2026-10-21T08:00:00+07:00'
HORIZON = 540


def make_stress_scenario(*, patients: int, repetition: int, seed: int = 2026) -> dict[str, Any]:
    """Deterministic, bounded instance; identical assumptions for both schedulers.

    Vary workload and patient mix while keeping resources, operating horizon and
    arrival distribution FIXED across load levels. A result gate never holds a room.
    """
    if type(patients) is not int or not 2 <= patients <= 40:
        raise ValueError('patients must be an integer from 2 through 40')
    if type(repetition) is not int or not 1 <= repetition <= 99:
        raise ValueError('repetition must be 1..99')
    if type(seed) is not int or not 0 <= seed < 2**31:
        raise ValueError('seed must be a nonnegative int < 2^31')

    rng = random.Random(seed + 100_003 * repetition + 409 * patients)
    resources = [
        {'id': 'ENT_A', 'kind': 'DOCTOR', 'windows': [{'start': 0, 'end': HORIZON}]},
        {'id': 'ENT_B', 'kind': 'DOCTOR', 'windows': [{'start': 0, 'end': 240},
                                                    {'start': 270, 'end': HORIZON}]},
        {'id': 'ENT_ROOM', 'kind': 'ROOM', 'windows': [{'start': 0, 'end': HORIZON}]},
        {'id': 'SCOPE_MACHINE', 'kind': 'MACHINE', 'windows': [{'start': 0, 'end': HORIZON}]},
        {'id': 'LAB_ROOM', 'kind': 'LAB', 'windows': [{'start': 0, 'end': HORIZON}]}
    ]
    generated = []
    for i in range(patients):
        pid = f'P{i+1:02d}'
        arrival = rng.choice([0, 5, 10, 15, 20, 25, 30, 35, 40, 45])
        ent_duration = rng.choice([15, 20, 20, 25])
        scope_duration = rng.choice([20, 25, 30])
        lab_duration = rng.choice([15, 20])
        ent = {'id': 'ent', 'serviceCode': 'ENT_EXAM', 'durationMinutes': ent_duration,
               'allowedResourceIds': ['ENT_A', 'ENT_B'], 'requiredResourceIds': ['ENT_ROOM']}
        scope = {'id': 'scope', 'serviceCode': 'ENDOSCOPY', 'durationMinutes': scope_duration,
                 'allowedResourceIds': ['SCOPE_MACHINE']}
        lab = {'id': 'lab', 'serviceCode': 'BLOOD_TEST', 'durationMinutes': lab_duration,
               'allowedResourceIds': ['LAB_ROOM'], 'resultLagMinutes': rng.choice([25, 30, 40])}
        kind = rng.randrange(3)
        if kind == 0:  # ENT before procedure
            scope['dependsOn'] = ['ent']
            steps = [ent, scope]
        elif kind == 1:  # Procedure before ENT review
            ent['dependsOn'] = ['scope']
            steps = [scope, ent]
        else:  # Lab results must be ready before physician review
            ent['dependsOn'] = ['lab']
            steps = [lab, ent]
        generated.append({'id': pid, 'arriveAtMinute': arrival, 'steps': steps})
    scenario = {
        'scenarioId': f'B11_L{patients:02d}_R{repetition:02d}',
        'anchorLocal': ANCHOR_LOCAL, 'horizonMinutes': HORIZON,
        'resources': resources, 'patients': generated,
    }
    validate_scenario(scenario)
    return scenario


def scenario_hash(scenario: dict) -> str:
    return sha256(json.dumps(scenario, sort_keys=True, ensure_ascii=False,
                             separators=(',', ':')).encode('utf-8')).hexdigest()


def percentile(values: list[int], q: float) -> float:
    if not values:
        raise ValueError('empty sample')
    if not 0 <= q <= 1:
        raise ValueError('q must be in [0,1]')
    ordered = sorted(values)
    # nearest-rank percentile, explicit discrete definition
    return float(ordered[max(0, ceil(len(values)*q)-1)])


def fairness(report: dict[str, Any]) -> dict[str, float | int]:
    metrics = report['patientMetrics']
    waits = [int(row['initialWaitMinutes']) for row in metrics]
    journeys = [int(row['journeyMinutes']) for row in metrics]
    return {
        'meanInitialWaitMinutes': round(mean(waits), 4),
        'p90InitialWaitMinutes': percentile(waits, 0.90),
        'maxInitialWaitMinutes': max(waits),
        'p90JourneyMinutes': percentile(journeys, 0.90),
        'maxJourneyMinutes': max(journeys),
    }


def run_instance(scenario: dict[str, Any], *, max_seconds: float) -> dict[str, Any]:
    """Do not label TIMEOUT/UNKNOWN or UNSCHEDULED as INFEASIBLE or improvement."""
    validate_scenario(scenario)
    begin_fcfs = perf_counter()
    fcfs = schedule_fcfs(scenario)
    fcfs_runtime = round(perf_counter() - begin_fcfs, 4)
    begin_cp = perf_counter()
    cp = optimize_journey(scenario, max_seconds=max_seconds)
    cp_runtime = round(perf_counter() - begin_cp, 4)
    if fcfs['status'] == 'FEASIBLE':
        verify_solution(scenario, fcfs)
    if cp['status'] in ('OPTIMAL', 'FEASIBLE'):
        verify_solution(scenario, cp)

    row: dict[str, Any] = {
        'scenarioId': scenario['scenarioId'],
        'scenarioSha256': scenario_hash(scenario),
        'patients': len(scenario['patients']),
        'steps': sum(len(p['steps']) for p in scenario['patients']),
        'fcfsStatus': fcfs['status'], 'cpSatStatus': cp['status'],
        'fcfsRuntimeSeconds': fcfs_runtime, 'cpSatRuntimeSeconds': cp_runtime,
        'comparable': False, 'syntheticDemoOnly': True,
    }
    if fcfs['status'] == 'FEASIBLE' and cp['status'] in ('OPTIMAL', 'FEASIBLE'):
        compared = compare_reports(scenario, cp, fcfs)
        row['comparable'] = compared['comparable']
        row['totalJourneyReductionPercent'] = compared['totalJourneyReductionPercent']
        row['fcfsTotalJourneyMinutes'] = compared['fcfs']['totalJourneyMinutes']
        row['cpSatTotalJourneyMinutes'] = compared['cpSat']['totalJourneyMinutes']
        row['fcfsObjective'] = compared['fcfs']['objectiveValue']
        row['cpSatObjective'] = compared['cpSat']['objectiveValue']
        row['fcfsMakespanMinute'] = compared['fcfs']['makespanMinute']
        row['cpSatMakespanMinute'] = compared['cpSat']['makespanMinute']
        for prefix, report in [('fcfs', fcfs), ('cpSat', cp)]:
            for field, value in fairness(report).items():
                row[prefix + field[0].upper() + field[1:]] = value
    return row


def aggregate(rows: list[dict[str, Any]]) -> dict[str, Any]:
    if not rows:
        raise ValueError('No experiments to aggregate')
    summary: dict[str, Any] = {}
    for load in sorted(set(r['patients'] for r in rows)):
        current = [r for r in rows if r['patients'] == load]
        valid = [r for r in current if r['comparable']]
        rec: dict[str, Any] = {
            'instances': len(current), 'pairedComparableInstances': len(valid),
            'cpSatOptimal': sum(r['cpSatStatus'] == 'OPTIMAL' for r in current),
            'cpSatFeasibleNotProvenOptimal': sum(r['cpSatStatus'] == 'FEASIBLE' for r in current),
            'fcfsFeasible': sum(r['fcfsStatus'] == 'FEASIBLE' for r in current),
            'cpSatStatusCounts': {status: sum(r['cpSatStatus'] == status for r in current)
                                  for status in sorted(set(r['cpSatStatus'] for r in current))},
            'meanCpSatRuntimeSeconds': round(mean(r['cpSatRuntimeSeconds'] for r in current), 4),
            'meanFcfsRuntimeSeconds': round(mean(r['fcfsRuntimeSeconds'] for r in current), 4),
            'meanJourneyReductionPercentPaired': None,
            'meanMaxInitialWaitDifferenceFcfsMinusCpSat': None,
        }
        if valid:
            rec['meanJourneyReductionPercentPaired'] = round(
                mean(r['totalJourneyReductionPercent'] for r in valid), 4)
            rec['meanMaxInitialWaitDifferenceFcfsMinusCpSat'] = round(mean(
                r['fcfsMaxInitialWaitMinutes'] - r['cpSatMaxInitialWaitMinutes'] for r in valid), 4)
        summary[str(load)] = rec
    return {
        'byLoad': summary,
        'totalInstances': len(rows),
        'pairedComparableInstances': sum(r['comparable'] for r in rows),
        'caveats': [
            'Synthetic demand and deterministic workload assumptions; no production deployment.',
            'Only paired feasible schedules are used for improvement statistics; failed/unknown cases remain visible.',
            'FCFS is greedy step-ready baseline, not strict whole-patient FIFO or global optimum.',
            'CP-SAT OPTIMAL is optimal only for the stated objective/constraints; FEASIBLE is not proof of optimality.',
            'Horizon, resources and arrival distribution held constant across loads; each load has independently sampled work mix.',
            'Means over a small number of repetitions are descriptive, not confidence intervals or clinical evidence.',
            'Result lag contributes to journey time, but not to resource occupancy.',
        ],
        'syntheticDemoOnly': True, 'productionReady': False,
    }
