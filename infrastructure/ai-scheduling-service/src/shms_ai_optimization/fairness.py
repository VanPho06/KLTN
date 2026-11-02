"""Bài 12: benchmark fairness caps without changing SHMS or training artifacts.

Fair-0: cap the WORST initial wait at greedy FCFS's worst initial wait.
Fair-15: same reference plus 15 minutes. The cap is not a clinical policy.
No claims about optimality unless CP-SAT reports OPTIMAL.
"""
from __future__ import annotations

from collections import Counter
from statistics import mean
from time import perf_counter
from typing import Any

from shms_ai_optimization.benchmark import fairness, scenario_hash
from shms_ai_optimization.fcfs import schedule_fcfs
from shms_ai_optimization.journey import optimize_journey, validate_scenario, verify_solution


def _duration_s(start: float) -> float:
    return round(perf_counter() - start, 4)


def _view(scenario: dict, result: dict, duration: float, cap: int | None = None) -> dict:
    """Comparable descriptive metrics; absent if no complete feasible schedule."""
    out = {'status': result['status'], 'runtimeSeconds': duration,
           'capMaxInitialWaitMinutes': cap, 'comparable': False}
    if result['status'] not in ('OPTIMAL', 'FEASIBLE'):
        out['reason'] = result.get('reason', 'No complete feasible solution within limit')
        return out
    verify_solution(scenario, result)
    waits = fairness(result)
    if cap is not None and waits['maxInitialWaitMinutes'] > cap:
        raise AssertionError('Returned schedule violates a declared hard wait cap')
    metrics = result['patientMetrics']
    out.update({
        'comparable': True,
        'objectiveValue': result['objectiveValue'],
        'bestObjectiveBound': result.get('bestObjectiveBound'),
        'totalJourneyMinutes': sum(x['journeyMinutes'] for x in metrics),
        'meanJourneyMinutes': round(mean(x['journeyMinutes'] for x in metrics), 4),
        'meanInitialWaitMinutes': waits['meanInitialWaitMinutes'],
        'p90InitialWaitMinutes': waits['p90InitialWaitMinutes'],
        'maxInitialWaitMinutes': waits['maxInitialWaitMinutes'],
        'makespanMinute': max(x['endMinute'] for x in result['schedule']),
        'patientInitialWaits': {x['patientId']: x['initialWaitMinutes'] for x in metrics},
    })
    return out


def _reduce_percent(reference: float, value: float) -> float | None:
    if reference <= 0:
        return None
    return round(100.0 * (reference - value) / reference, 4)


def compare_fairness(scenario: dict[str, Any], *, max_seconds: float = 5.0,
                     slacks: tuple[int, ...] = (0, 15)) -> dict[str, Any]:
    """All methods share one scenario; each CP-SAT solve has its own time budget.

    FCFS UNSCHEDULED -> fair variants SKIPPED; no unsound cap inferred.
    UNKNOWN means not solved within budget, never 'INFEASIBLE'.
    """
    parsed = validate_scenario(scenario)
    if not (0.1 <= float(max_seconds) <= 120):
        raise ValueError('max_seconds must be between 0.1 and 120')
    if not slacks or len(set(slacks)) != len(slacks) or any(type(x) is not int or x < 0 for x in slacks):
        raise ValueError('slacks must be distinct nonnegative integer minutes')

    start = perf_counter()
    base = schedule_fcfs(scenario)
    fcfs_view = _view(scenario, base, _duration_s(start))
    start = perf_counter()
    original = optimize_journey(scenario, max_seconds=max_seconds)
    original_view = _view(scenario, original, _duration_s(start))
    variants: dict[str, dict] = {'fcfs': fcfs_view, 'original': original_view}
    fcfs_max = fcfs_view.get('maxInitialWaitMinutes')
    for slack in slacks:
        name = f'fair_{slack}'
        if fcfs_max is None:
            variants[name] = {'status': 'SKIPPED', 'comparable': False,
                              'capMaxInitialWaitMinutes': None,
                              'reason': 'FCFS does not provide a complete feasible reference schedule'}
            continue
        cap = int(fcfs_max) + slack
        start = perf_counter()
        candidate = optimize_journey(scenario, max_seconds=max_seconds,
                                     max_initial_wait_minutes=cap)
        variants[name] = _view(scenario, candidate, _duration_s(start), cap)

    for name, rec in variants.items():
        if name == 'fcfs' or not rec['comparable'] or not fcfs_view['comparable']:
            continue
        rec['journeyReductionPercentVsFcfs'] = _reduce_percent(
            fcfs_view['totalJourneyMinutes'], rec['totalJourneyMinutes'])
        rec['maxInitialWaitChangeVsFcfsMinutes'] = (
            rec['maxInitialWaitMinutes'] - fcfs_view['maxInitialWaitMinutes'])
        rec['meanInitialWaitChangeVsFcfsMinutes'] = round(
            rec['meanInitialWaitMinutes'] - fcfs_view['meanInitialWaitMinutes'], 4)
        rec['patientsWaitLongerThanFcfs'] = sum(
            val > fcfs_view['patientInitialWaits'][pid]
            for pid, val in rec['patientInitialWaits'].items())
    return {
        'scenarioId': parsed['scenarioId'],
        'scenarioSha256': scenario_hash(scenario),
        'patients': len(parsed['patients']),
        'steps': parsed['totalSteps'],
        'maxSecondsPerCpSat': float(max_seconds),
        'fairnessReference': 'max(initial wait) of greedy step-ready FCFS',
        'variants': variants,
        'syntheticDemoOnly': True, 'productionReady': False,
        'caveats': [
            'Reference cap is relative to FCFS, NOT an approved hospital maximum wait policy.',
            'Cap constrains the worst first-service wait, not every individual against FCFS.',
            'Initial wait is arrival to first step; does not constrain every inter-step wait.',
            'Each CP-SAT variant has a separate wall-clock limit; FEASIBLE does not prove optimal.',
            'An UNKNOWN status is not evidence of an infeasible policy.',
            'Synthetic scenario only; no writes to MongoDB or S2.',
        ],
    }


def aggregate_fairness(rows: list[dict[str, Any]]) -> dict[str, Any]:
    if not rows:
        raise ValueError('Cannot aggregate an empty benchmark')
    by_load = {}
    for n in sorted({r['patients'] for r in rows}):
        subset = [r for r in rows if r['patients'] == n]
        names = sorted({name for r in subset for name in r['variants']})
        methods = {}
        for name in names:
            selected = [r['variants'][name] for r in subset if name in r['variants']]
            comparable = [m for m in selected if m['comparable']]
            reducible = [m for m in comparable if m.get('journeyReductionPercentVsFcfs') is not None]
            methods[name] = {
                'instances': len(selected), 'completeFeasible': len(comparable),
                'statusCounts': dict(sorted(Counter(m['status'] for m in selected).items())),
                'meanRuntimeSeconds': round(mean(m['runtimeSeconds'] for m in selected if 'runtimeSeconds' in m), 4)
                    if any('runtimeSeconds' in m for m in selected) else None,
                'meanJourneyReductionPercentVsFcfsPaired': round(mean(
                    m['journeyReductionPercentVsFcfs'] for m in reducible), 4) if reducible else None,
                'meanMaxInitialWaitMinutesComparable': round(mean(
                    m['maxInitialWaitMinutes'] for m in comparable), 4) if comparable else None,
                'meanPatientsWaitLongerThanFcfsPaired': round(mean(
                    m['patientsWaitLongerThanFcfs'] for m in comparable if 'patientsWaitLongerThanFcfs' in m), 4)
                    if any('patientsWaitLongerThanFcfs' in m for m in comparable) else None,
            }
        by_load[str(n)] = {'instances': len(subset), 'methods': methods}
    return {'totalInstances': len(rows), 'byLoad': by_load,
            'syntheticDemoOnly': True, 'productionReady': False}
