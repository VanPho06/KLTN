"""Bài 15: event-driven RESEARCH ONLY re-planning of outpatient journeys.

No MongoDB/S2 writes. Only steps not started may be re-planned.  Actual service
lengths are revealed at the originally expected end of a running task if it
is still busy (a simplified overrun-ETA oracle, explicitly NOT a real sensor).
Future service durations remain those in the chosen planning scenario.

This is a deterministic single-day discrete-event simulator, not a production
hospital dispatcher. Existing `journey.py` is not modified.
"""
from __future__ import annotations

from collections import defaultdict
from copy import deepcopy
from math import ceil, isfinite
from typing import Any

from shms_ai_optimization.journey import validate_scenario, verify_solution
from shms_ai_optimization.recovery import diagnose_residual_failure


def scaled_truth(base: dict, factor: float) -> dict:
    """Synthetic realized service durations; result-release lag is NOT scaled."""
    if isinstance(factor, bool) or not isinstance(factor, (float, int)) or not isfinite(factor) or not 1.0 <= factor <= 2.0:
        raise ValueError('realization factor must be within [1.0,2.0]')
    data = deepcopy(base)
    for patient in data['patients']:
        for step in patient['steps']:
            step['durationMinutes'] = ceil(step['durationMinutes'] * factor)
    validate_scenario(data)
    return data


def _specs(data: dict) -> dict[tuple[str, str], dict]:
    return {(p['id'], s['id']): s for p in data['patients'] for s in p['steps']}


def _plan_by_key(plan: dict) -> dict[tuple[str, str], dict]:
    return {(e['patientId'], e['stepId']): e for e in plan['schedule']}


def _summarize(data: dict, events: list[dict]) -> tuple[list[dict], dict]:
    grouped: dict[str, list[dict]] = defaultdict(list)
    for evt in events:
        grouped[evt['patientId']].append(evt)
    patient_metrics = []
    for p in data['patients']:
        all_steps = grouped[p['id']]
        first = min(e['startMinute'] for e in all_steps)
        finish = max(e['endMinute'] for e in all_steps)
        journey = finish - p['arriveAtMinute']
        patient_metrics.append({
            'patientId': p['id'], 'arriveAtMinute': p['arriveAtMinute'],
            'firstServiceMinute': first, 'finishMinute': finish,
            'journeyMinutes': journey, 'initialWaitMinutes': first - p['arriveAtMinute'],
            'nonServiceMinutes': journey - sum(e['durationMinutes'] for e in all_steps),
        })
    total = sum(p['journeyMinutes'] for p in patient_metrics)
    waits = [p['initialWaitMinutes'] for p in patient_metrics]
    return patient_metrics, {
        'totalJourneyMinutes': total,
        'meanJourneyMinutes': round(total / len(patient_metrics), 4),
        'meanInitialWaitMinutes': round(sum(waits) / len(waits), 4),
        'maxInitialWaitMinutes': max(waits),
        'makespanMinute': max(e['endMinute'] for e in events),
    }


def replan_pending(planning_scenario: dict, current_plan: dict,
                   started: dict[tuple[str, str], dict], now: int,
                   *, max_seconds: float = 3.0,
                   max_initial_wait_minutes: int | None = None) -> dict:
    """Freeze started steps and their currently known ends; solve remaining CP-SAT.

    `started` rows contain start, chosen resource, and *known* end (not hidden
    future end). This solves the residual as-of snapshot, not a clairvoyant run.
    """
    parsed = validate_scenario(planning_scenario)
    if not isinstance(now, int) or isinstance(now, bool) or not 0 <= now <= parsed['horizonMinutes']:
        raise ValueError('Invalid now')
    if not 0.1 <= float(max_seconds) <= 120:
        raise ValueError('max_seconds must be [0.1,120]')
    if max_initial_wait_minutes is not None and (type(max_initial_wait_minutes) is not int or max_initial_wait_minutes < 0):
        raise ValueError('Invalid fairness cap')
    try:
        from ortools.sat.python import cp_model
    except ImportError as exc:
        raise RuntimeError('Install OR-Tools via requirements-optimization.txt') from exc

    reference = _plan_by_key(current_plan)
    original = _specs(planning_scenario)
    if set(reference) != set(original) or not set(started) <= set(original):
        raise ValueError('Current plan/started steps do not match scenario')
    for key, fixed in started.items():
        if fixed['resourceId'] not in original[key]['allowedResourceIds']:
            raise ValueError('Frozen resource not permitted')
        if fixed['startMinute'] > now or fixed['knownEndMinute'] <= fixed['startMinute']:
            raise ValueError('Malformed frozen step')

    model = cp_model.CpModel()
    horizon = parsed['horizonMinutes']
    occupations: dict[str, list] = defaultdict(list)
    patient_intervals: dict[str, list] = defaultdict(list)
    variables: dict[tuple[str, str], dict] = {}
    completion, secondary = [], []
    for patient in parsed['patients']:
        pid, arrival = patient['id'], patient['arriveAtMinute']
        ends, starts = [], []
        for step in patient['steps']:
            key = (pid, step['id'])
            if key in started:
                frozen = started[key]
                start_value, end_value = frozen['startMinute'], frozen['knownEndMinute']
                if end_value > horizon:
                    return {'scenarioId': parsed['scenarioId'], 'status': 'INFEASIBLE',
                            'reason': 'Frozen step extends beyond horizon'}
                start = model.new_constant(start_value)
                end = model.new_constant(end_value)
                duration = end_value - start_value
                assigned = frozen['resourceId']
                used = [assigned, *step.get('requiredResourceIds', [])]
                if not all(any(start_value >= lo and end_value <= hi
                               for lo, hi in parsed['resources'][rid]['windows']) for rid in used):
                    return {'scenarioId': parsed['scenarioId'], 'status': 'INFEASIBLE',
                            'reason': 'Observed frozen step exceeds resource availability window'}
                interval = model.new_interval_var(start, duration, end, f'frozen_{pid}_{step["id"]}')
                for rid in used:
                    occupations[rid].append(interval)
                assignments = [(assigned, None)]
            else:
                duration = step['durationMinutes']
                lb = max(now, arrival)
                start = model.new_int_var(lb, horizon, f'start_{pid}_{step["id"]}')
                end = model.new_int_var(lb, horizon, f'end_{pid}_{step["id"]}')
                model.add(end == start + duration)
                interval = model.new_interval_var(start, duration, end, f'patient_{pid}_{step["id"]}')
                assignments = []
                for rid in step['allowedResourceIds']:
                    for idx, (lo, hi) in enumerate(parsed['resources'][rid]['windows']):
                        if hi - lo < duration:
                            continue
                        use = model.new_bool_var(f'choose_{pid}_{step["id"]}_{rid}_{idx}')
                        choice = model.new_optional_interval_var(start, duration, end, use,
                                                                  f'res_{pid}_{step["id"]}_{rid}_{idx}')
                        model.add(start >= lo).only_enforce_if(use)
                        model.add(end <= hi).only_enforce_if(use)
                        occupations[rid].append(choice)
                        assignments.append((rid, use))
                if not assignments:
                    return {'scenarioId': parsed['scenarioId'], 'status': 'INFEASIBLE',
                            'reason': f'No primary resource window for {pid}/{step["id"]}'}
                model.add_exactly_one(v for _, v in assignments)
                for rid in step.get('requiredResourceIds', []):
                    occupations[rid].append(interval)
                    alternatives = []
                    for idx, (lo, hi) in enumerate(parsed['resources'][rid]['windows']):
                        if hi - lo >= duration:
                            choice = model.new_bool_var(f'fixed_{pid}_{step["id"]}_{rid}_{idx}')
                            model.add(start >= lo).only_enforce_if(choice)
                            model.add(end <= hi).only_enforce_if(choice)
                            alternatives.append(choice)
                    if not alternatives:
                        return {'scenarioId': parsed['scenarioId'], 'status': 'INFEASIBLE',
                                'reason': f'No required resource window for {pid}/{step["id"]}/{rid}'}
                    model.add_exactly_one(alternatives)
                hint = reference[key]
                if hint['startMinute'] >= lb and hint['endMinute'] <= horizon and hint['durationMinutes'] == duration:
                    model.add_hint(start, hint['startMinute'])
            patient_intervals[pid].append(interval)
            variables[key] = {'start': start, 'end': end, 'assignments': assignments,
                              'duration': duration, 'step': step}
            ends.append(end)
            starts.append(start)
            secondary.append(start - arrival)
        finish = model.new_int_var(arrival, horizon, f'finish_{pid}')
        model.add_max_equality(finish, ends)
        completion.append(finish - arrival)
        if max_initial_wait_minutes is not None:
            first = model.new_int_var(arrival, horizon, f'first_{pid}')
            model.add_min_equality(first, starts)
            model.add(first - arrival <= max_initial_wait_minutes)
    for slots in occupations.values():
        model.add_no_overlap(slots)
    for slots in patient_intervals.values():
        model.add_no_overlap(slots)
    for patient in parsed['patients']:
        for step in patient['steps']:
            start = variables[(patient['id'], step['id'])]['start']
            for dep in step.get('dependsOn', []):
                previous = variables[(patient['id'], dep)]
                model.add(start >= previous['end'] + previous['step'].get('resultLagMinutes', 0))
    model.minimize(100 * sum(completion) + sum(secondary))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = float(max_seconds)
    solver.parameters.num_search_workers = 1
    solver.parameters.random_seed = 0
    status = solver.solve(model)
    name = solver.status_name(status)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return {'scenarioId': parsed['scenarioId'], 'status': name,
                'reason': 'No residual schedule' if name == 'INFEASIBLE' else 'Solver time limit/UNKNOWN',
                'syntheticDemoOnly': True, 'productionReady': False}
    events = []
    for p in parsed['patients']:
        for step in p['steps']:
            key = (p['id'], step['id'])
            entry = variables[key]
            if key in started:
                assigned = started[key]['resourceId']
            else:
                chosen = [rid for rid, var in entry['assignments'] if solver.value(var)]
                if len(chosen) != 1:
                    raise AssertionError('Not exactly one assigned resource')
                assigned = chosen[0]
            events.append({
                'patientId': p['id'], 'stepId': step['id'],
                'serviceCode': step['serviceCode'], 'resourceId': assigned,
                'startMinute': solver.value(entry['start']), 'endMinute': solver.value(entry['end']),
                'durationMinutes': entry['duration'],
                'requiredResourceIds': list(step.get('requiredResourceIds', [])),
                'resultLagMinutes': step.get('resultLagMinutes', 0),
            })
    events.sort(key=lambda e: (e['startMinute'], e['patientId'], e['stepId']))
    patient_metrics, summary = _summarize(planning_scenario, events)
    adjusted = deepcopy(planning_scenario)
    for p in adjusted['patients']:
        for step in p['steps']:
            key = (p['id'], step['id'])
            if key in started:
                fixed = started[key]
                step['durationMinutes'] = fixed['knownEndMinute'] - fixed['startMinute']
    result = {
        'scenarioId': parsed['scenarioId'], 'anchorLocal': parsed['anchorLocal'],
        'status': name, 'objectiveValue': solver.objective_value,
        'bestObjectiveBound': solver.best_objective_bound,
        'schedule': events, 'patientMetrics': patient_metrics, 'summary': summary,
        'syntheticDemoOnly': True, 'productionReady': False,
    }
    verify_solution(adjusted, result)
    return result


def simulate_rolling_replan(truth: dict, planned_scenario: dict, initial_plan: dict, *,
                            factor: float, max_seconds: float = 3.0,
                            max_replans: int = 30,
                            max_initial_wait_minutes: int | None = None,
                            diagnose_on_failure: bool = False) -> dict:
    """Replay one day: preserve started steps and re-optimize remaining upon overrun.

    At its *planned* end, an unfinished step announces a synthetic reliable ETA
    equal to its eventual realized end. Other unannounced overruns are hidden.
    Returns an explicit incomplete status if solver or horizon cannot recover.
    """
    base = validate_scenario(truth)
    validate_scenario(planned_scenario)
    if type(diagnose_on_failure) is not bool:
        raise ValueError('diagnose_on_failure must be boolean')
    if type(max_replans) is not int or not 0 <= max_replans <= 100:
        raise ValueError('max_replans must be [0,100]')
    if initial_plan.get('status') not in ('OPTIMAL', 'FEASIBLE'):
        raise ValueError('Initial plan must be feasible')
    verify_solution(planned_scenario, initial_plan)
    true_specs, plan_specs = _specs(truth), _specs(planned_scenario)
    if set(true_specs) != set(plan_specs) or set(_plan_by_key(initial_plan)) != set(true_specs):
        raise ValueError('Truth and plan have different steps')
    for key in true_specs:
        if (true_specs[key]['serviceCode'] != plan_specs[key]['serviceCode'] or
            true_specs[key].get('resultLagMinutes', 0) != plan_specs[key].get('resultLagMinutes', 0)):
            raise ValueError('Truth and plan must share service types and result gates')
    realized = scaled_truth(truth, factor)
    actual_specs = _specs(realized)
    arrivals = {p['id']: p['arriveAtMinute'] for p in truth['patients']}
    current = initial_plan
    started: dict[tuple[str, str], dict] = {}
    announced: set[tuple[str, str]] = set()
    changes: list[dict] = []
    reason = None
    final_status = 'COMPLETE'
    horizon = base['horizonMinutes']

    def state_for_replan(now: int) -> dict:
        return {key: {
            'startMinute': row['startMinute'], 'resourceId': row['resourceId'],
            'knownEndMinute': (row['actualEndMinute'] if key in announced or now >= row['actualEndMinute']
                               else row['expectedEndMinute']),
        } for key, row in started.items()}

    def attempt_repair(t: int, cause: str) -> bool:
        nonlocal current, final_status, reason
        if len(changes) >= max_replans:
            final_status, reason = 'REPLAN_LIMIT', 'Maximum number of repairs exceeded'
            return False
        result = replan_pending(planned_scenario, current, state_for_replan(t), t,
                                max_seconds=max_seconds,
                                max_initial_wait_minutes=max_initial_wait_minutes)
        entry = {'atMinute': t, 'cause': cause, 'status': result['status'],
                 'changedPendingSteps': None}
        if result['status'] in ('OPTIMAL', 'FEASIBLE'):
            before, after = _plan_by_key(current), _plan_by_key(result)
            entry['changedPendingSteps'] = sum(
                before[key]['startMinute'] != after[key]['startMinute'] or
                before[key]['resourceId'] != after[key]['resourceId']
                for key in true_specs if key not in started)
            current = result
        else:
            final_status = 'REPLAN_' + result['status']
            reason = result.get('reason', 'Repair unavailable')
            if (diagnose_on_failure and result['status'] == 'INFEASIBLE'
                    and max_initial_wait_minutes is not None):
                entry['failureDiagnosis'] = diagnose_residual_failure(
                    planned_scenario, current, state_for_replan(t), t,
                    fairness_cap_minutes=max_initial_wait_minutes,
                    solver_fn=replan_pending, probe_max_seconds=max_seconds)
        changes.append(entry)
        return result['status'] in ('OPTIMAL', 'FEASIBLE')

    for minute in range(horizon + 1):
        # Event discovered at expected finish: step has not completed on time.
        overdue = [key for key, row in started.items() if key not in announced
                   and row['expectedEndMinute'] <= minute < row['actualEndMinute']]
        if overdue:
            announced.update(overdue)
            if len(started) < len(true_specs) and not attempt_repair(minute, 'duration_overrun'):
                break
        # At one time instant, several independent steps may start concurrently.
        for _ in range(len(true_specs) + 2):
            pending = [e for e in current['schedule']
                       if (e['patientId'], e['stepId']) not in started and e['startMinute'] <= minute]
            pending.sort(key=lambda e: (e['startMinute'], e['patientId'], e['stepId']))
            if not pending:
                break
            blocked = False
            for e in pending:
                key = (e['patientId'], e['stepId'])
                if key in started:
                    continue
                s = actual_specs[key]
                dependency_ready = all(
                    (e['patientId'], dep) in started and
                    started[(e['patientId'], dep)]['actualEndMinute'] +
                    actual_specs[(e['patientId'], dep)].get('resultLagMinutes', 0) <= minute
                    for dep in s.get('dependsOn', []))
                occupied = [e['resourceId'], *s.get('requiredResourceIds', []), 'PATIENT:' + e['patientId']]
                resource_ready = all(
                    not any(
                        other['startMinute'] <= minute < other['actualEndMinute'] and
                        rid in [other['resourceId'], *actual_specs[other_key].get('requiredResourceIds', []),
                                'PATIENT:' + other_key[0]]
                        for other_key, other in started.items())
                    for rid in occupied)
                if not (dependency_ready and resource_ready):
                    blocked = True
                    break
                started[key] = {
                    'startMinute': minute, 'resourceId': e['resourceId'],
                    'expectedEndMinute': minute + plan_specs[key]['durationMinutes'],
                    'actualEndMinute': minute + s['durationMinutes'],
                }
            if not blocked:
                break
            if not attempt_repair(minute, 'blocked_step'):
                break
        if final_status != 'COMPLETE':
            break
        if len(started) == len(true_specs):
            break
    if final_status == 'COMPLETE' and len(started) != len(true_specs):
        final_status, reason = 'UNSCHEDULED', 'Horizon reached with pending tasks'
    result: dict[str, Any] = {
        'status': final_status, 'reason': reason, 'durationMultiplier': factor,
        'replanCount': len(changes), 'replanEvents': changes,
        'startedSteps': len(started), 'totalSteps': len(true_specs),
        'syntheticDemoOnly': True, 'productionReady': False,
        'assumption': 'At planned end of an overrun, a synthetic ETA reveals its actual end; future work durations stay unknown.',
    }
    if final_status != 'COMPLETE':
        return result
    events = []
    for patient in realized['patients']:
        for step in patient['steps']:
            key = (patient['id'], step['id'])
            row = started[key]
            events.append({
                'patientId': patient['id'], 'stepId': step['id'],
                'serviceCode': step['serviceCode'], 'resourceId': row['resourceId'],
                'startMinute': row['startMinute'], 'endMinute': row['actualEndMinute'],
                'durationMinutes': step['durationMinutes'],
                'requiredResourceIds': list(step.get('requiredResourceIds', [])),
                'resultLagMinutes': step.get('resultLagMinutes', 0),
            })
    events.sort(key=lambda e: (e['startMinute'], e['patientId'], e['stepId']))
    patient_metrics, summary = _summarize(realized, events)
    final_plan = {'status': 'FEASIBLE', 'scenarioId': realized['scenarioId'],
                  'schedule': events, 'patientMetrics': patient_metrics, 'summary': summary}
    try:
        verify_solution(realized, final_plan)
    except (AssertionError, ValueError, KeyError) as exc:
        result.update({'status': 'REALIZED_CONSTRAINT_VIOLATION', 'reason': str(exc) or 'Resource/precedence/window violation'})
        return result
    result.update({'status': 'COMPLETE', 'metrics': summary,
                   'patientsDelayedVsInitialStarts': sum(
                       min(e['startMinute'] for e in events if e['patientId'] == p['id']) >
                       min(e['startMinute'] for e in initial_plan['schedule'] if e['patientId'] == p['id'])
                       for p in realized['patients']),
                   'stepsMovedVsInitialPlan': sum(
                       e['startMinute'] != _plan_by_key(initial_plan)[(e['patientId'], e['stepId'])]['startMinute'] or
                       e['resourceId'] != _plan_by_key(initial_plan)[(e['patientId'], e['stepId'])]['resourceId']
                       for e in events),
                   'schedule': events})
    return result
