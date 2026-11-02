"""Bài 14: paired fixed-start what-if evaluation for research-only schedules.

This is NOT a live discrete-event simulation: starts never move after overruns.
Unsafe realizations have no comparable journey/benefit metric.
"""
from __future__ import annotations

from copy import deepcopy
from math import ceil, isfinite
from typing import Any

from shms_ai_integration.bridge import fixed_start_realization_audit
from shms_ai_optimization.journey import validate_scenario
from shms_ai_optimization.fcfs import compare_reports


ALGORITHMS = ('fcfs_original', 'cp_sat_original', 'fcfs_ml_input', 'cp_sat_ml_input')


def realized_scenario(baseline: dict[str, Any], multiplier: float) -> dict[str, Any]:
    """Generate reproducible sensitivity workload: scale only *primary* step durations.

    Result lags remain scenario assumptions. 1.0 is the original synthetic truth.
    This is a deliberately simplistic stress mechanism, not a clinical stochastic model.
    """
    validate_scenario(baseline)
    if isinstance(multiplier, bool) or not isinstance(multiplier, (float, int)) or not isfinite(multiplier):
        raise ValueError('multiplier must be finite')
    if not 1.0 <= multiplier <= 2.0:
        raise ValueError('research multiplier must lie within [1.0, 2.0]')
    data = deepcopy(baseline)
    for patient in data['patients']:
        for step in patient['steps']:
            step['durationMinutes'] = ceil(step['durationMinutes'] * multiplier)
    validate_scenario(data)
    return data


def fixed_start_outcome(actual_scenario: dict, proposed: dict) -> dict[str, Any]:
    """Recalculate metrics using identical realized durations for candidate plans.

    A planned start is held fixed. Any resource/gate/window violation means the plan is
    operationally unverified; don't report its realized objective as a comparable win.
    """
    validate_scenario(actual_scenario)
    status = proposed.get('status', 'MISSING')
    if status not in ('OPTIMAL', 'FEASIBLE'):
        return {'planStatus': status, 'checked': False, 'validUnderFixedStarts': False,
                'reason': 'no_feasible_plan', 'metrics': None}
    audit = fixed_start_realization_audit(actual_scenario, proposed)
    if audit.get('anyViolation'):
        return {'planStatus': status, 'checked': True, 'validUnderFixedStarts': False,
                'violations': {name: audit[name] for name in (
                    'resourceOrPatientOverlapPairs','resourceWindowViolations',
                    'precedenceOrResultGateViolations')}, 'metrics': None}

    patients = {p['id']: p for p in actual_scenario['patients']}
    true_steps = {(p['id'], s['id']): s for p in actual_scenario['patients'] for s in p['steps']}
    events: dict[str, list[tuple[int, int]]] = {pid: [] for pid in patients}
    tie_term = 0
    for evt in proposed['schedule']:
        pid, sid = evt['patientId'], evt['stepId']
        start = evt['startMinute']
        real_end = start + true_steps[(pid, sid)]['durationMinutes']
        events[pid].append((start, real_end))
        tie_term += start - patients[pid]['arriveAtMinute']
    per_patient = []
    for pid, patient in patients.items():
        own = events[pid]
        if not own:
            raise ValueError(f'Missing patient {pid}')
        arrival = patient['arriveAtMinute']
        first = min(start for start, _ in own)
        finish = max(end for _, end in own)
        per_patient.append({'patientId': pid, 'journeyMinutes': finish-arrival,
                            'initialWaitMinutes': first-arrival, 'finishMinute': finish})
    total = sum(p['journeyMinutes'] for p in per_patient)
    return {'planStatus': status, 'checked': True, 'validUnderFixedStarts': True,
            'violations': {'resourceOrPatientOverlapPairs': 0, 'resourceWindowViolations': 0,
                           'precedenceOrResultGateViolations': 0},
            'metrics': {'totalJourneyMinutes': total,
                        'meanJourneyMinutes': round(total/len(per_patient), 4),
                        'maxInitialWaitMinutes': max(p['initialWaitMinutes'] for p in per_patient),
                        'meanInitialWaitMinutes': round(sum(p['initialWaitMinutes'] for p in per_patient)/len(per_patient), 4),
                        'makespanMinute': max(p['finishMinute'] for p in per_patient),
                        'objectiveValueCommonRealization': 100 * total + tie_term}}


def evaluate_pairs(original: dict, ml_input: dict, plans: dict[str, dict], multipliers: list[float],
                   fairness_cap_minutes: int | None = None) -> dict[str, Any]:
    """Pairwise comparison within the same planned assumptions AND realized workload."""
    validate_scenario(original)
    validate_scenario(ml_input)
    if set(plans) != set(ALGORITHMS):
        raise ValueError('Expected four named candidate plans')
    if not multipliers or len(set(multipliers)) != len(multipliers):
        raise ValueError('Provide distinct multipliers')
    planning_pairs: dict[str, Any] = {}
    for key, scenario, cp, fcfs in (
        ('original_input', original, plans['cp_sat_original'], plans['fcfs_original']),
        ('ml_input', ml_input, plans['cp_sat_ml_input'], plans['fcfs_ml_input']),
    ):
        if cp.get('status') in ('OPTIMAL', 'FEASIBLE') and fcfs.get('status') == 'FEASIBLE':
            comp = compare_reports(scenario, cp, fcfs)
            fcfs_max_wait = max(x['initialWaitMinutes'] for x in fcfs['patientMetrics'])
            planning_pairs[key] = {
                'fcfsMeetsCpSatFairnessCap': (fairness_cap_minutes is None or fcfs_max_wait <= fairness_cap_minutes),
                'comparable': comp['comparable'], 'cpSatStatus': cp['status'],
                'fcfsStatus': fcfs['status'],
                'totalJourneyReductionPercent': comp['totalJourneyReductionPercent'],
                'cpSatTotalJourneyMinutes': comp['cpSat']['totalJourneyMinutes'],
                'fcfsTotalJourneyMinutes': comp['fcfs']['totalJourneyMinutes'],
            }
        else:
            planning_pairs[key] = {'comparable': False,
                'cpSatStatus': cp.get('status'), 'fcfsStatus': fcfs.get('status'),
                'reason': 'At least one complete feasible plan is missing'}

    sensitivity = []
    for multiplier in multipliers:
        actual = realized_scenario(original, multiplier)
        outcomes = {key: fixed_start_outcome(actual, plan) for key, plan in plans.items()}
        def safe_comparison(a: str, b: str) -> dict[str, Any]:
            left, right = outcomes[a], outcomes[b]
            if not (left['validUnderFixedStarts'] and right['validUnderFixedStarts']):
                return {'comparable': False, 'reason': 'at_least_one_plan_has_violations_or_no_solution'}
            ml_total = left['metrics']['totalJourneyMinutes']
            reference_total = right['metrics']['totalJourneyMinutes']
            return {'comparable': True, 'mlTotalJourneyMinutes': ml_total,
                    'referenceTotalJourneyMinutes': reference_total,
                    'mlMinusReferenceMinutes': ml_total-reference_total,
                    'mlReductionPercent': round(100*(reference_total-ml_total)/reference_total, 4) if reference_total else None}
        sensitivity.append({'durationMultiplier': multiplier, 'outcomes': outcomes,
                            'cpSatMlVsOriginalSameRealization': safe_comparison('cp_sat_ml_input', 'cp_sat_original'),
                            'fcfsMlVsOriginalSameRealization': safe_comparison('fcfs_ml_input','fcfs_original')})
    return {
        'scenarioId': original['scenarioId'],
        'planningComparisonOnSameInputs': planning_pairs,
        'fixedStartSensitivityOnSameRealizedDurations': sensitivity,
        'interpretation': [
            'Planning pair comparisons use SAME input durations, but FCFS may not satisfy the CP-SAT-specific fairness cap; check fcfsMeetsCpSatFairnessCap.',
            'Realization comparisons use exactly the same synthetic durations across candidate schedules.',
            'A fixed-start violation invalidates performance comparison; no repair/replanning is simulated.',
            'Duration multipliers are stress assumptions, NOT empirically validated prediction errors.',
            'The exam predictor at planned arrival is only a proxy; result-release performedAt is unavailable in advance.',
            'Models and candidate schedules are NOT production ready.'
        ],
        'syntheticDemoOnly': True, 'productionReady': False,
    }
