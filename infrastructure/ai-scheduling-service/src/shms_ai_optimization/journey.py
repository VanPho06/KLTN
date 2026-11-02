"""Isolated synthetic outpatient journey scheduling with Google OR-Tools CP-SAT.

RESEARCH ONLY. The input is an explicit scenario, *not* SHMS operational data.
No clinical validation, mandatory slot enforcement, production reservation, or overbooking.
Times are integer minutes from an anchor in the scenario's local time zone.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from typing import Any


class ScenarioValidationError(ValueError):
    pass


def _int(value: Any, name: str, minimum: int = 0) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < minimum:
        raise ScenarioValidationError(f'{name}: requires integer >= {minimum}')
    return value


def _items(obj: dict, key: str) -> list:
    arr = obj.get(key)
    if not isinstance(arr, list) or not arr:
        raise ScenarioValidationError(f'{key}: must be nonempty list')
    return arr


def validate_scenario(data: dict[str, Any]) -> dict[str, Any]:
    """Strict enough to prevent invalid demo schedules and misleading optimization claims."""
    if not isinstance(data, dict):
        raise ScenarioValidationError('Scenario must be a JSON object')
    sid = data.get('scenarioId')
    if not isinstance(sid, str) or not (1 <= len(sid) <= 50) or not sid.replace('_', '').isalnum():
        raise ScenarioValidationError('Invalid scenarioId')
    if not isinstance(data.get('anchorLocal'), str) or not data['anchorLocal']:
        raise ScenarioValidationError('anchorLocal must be ISO local datetime with offset')
    try:
        from datetime import datetime, timedelta
        stamp = datetime.fromisoformat(data['anchorLocal'])
        if stamp.tzinfo is None or stamp.utcoffset() is None or abs(stamp.utcoffset()) > timedelta(hours=14):
            raise ValueError('Timezone offset missing')
    except ValueError as exc:
        raise ScenarioValidationError('anchorLocal must be offset-aware ISO datetime') from exc
    horizon = _int(data.get('horizonMinutes'), 'horizonMinutes', 1)
    if horizon > 1440:
        raise ScenarioValidationError('Demo horizon must be <= 1440 minutes')

    resources = _items(data, 'resources')
    resource_map: dict[str, dict] = {}
    for res in resources:
        if not isinstance(res, dict) or not isinstance(res.get('id'), str) or not res['id']:
            raise ScenarioValidationError('Resource requires nonempty id')
        rid = res['id']
        if rid in resource_map:
            raise ScenarioValidationError(f'Duplicate resource id: {rid}')
        windows = _items(res, 'windows')
        normalized = []
        for window in windows:
            if not isinstance(window, dict):
                raise ScenarioValidationError(f'Invalid window on {rid}')
            lo = _int(window.get('start'), f'{rid}.window.start')
            hi = _int(window.get('end'), f'{rid}.window.end', 1)
            if not (lo < hi <= horizon):
                raise ScenarioValidationError(f'Invalid resource window on {rid}')
            normalized.append((lo, hi))
        normalized.sort()
        if any(b[0] < a[1] for a, b in zip(normalized, normalized[1:])):
            raise ScenarioValidationError(f'Overlapping availability windows on {rid}')
        # Fixed occupancy is sourced from existing work, NOT predicted queue waiting.
        # Optional for backwards compatibility with existing research scenarios.
        busy = res.get('busyIntervals', [])
        if not isinstance(busy, list) or len(busy) > 100:
            raise ScenarioValidationError(f'{rid}.busyIntervals: must be a list of at most 100 blocks')
        normalized_busy = []
        for index, interval in enumerate(busy):
            if not isinstance(interval, dict) or set(interval) != {'start', 'end'}:
                raise ScenarioValidationError(f'Invalid busy interval on {rid} at {index}')
            start = _int(interval.get('start'), f'{rid}.busyIntervals[{index}].start')
            end = _int(interval.get('end'), f'{rid}.busyIntervals[{index}].end', 1)
            if not start < end <= horizon:
                raise ScenarioValidationError(f'Invalid busy interval range on {rid}')
            normalized_busy.append((start, end))
        normalized_busy.sort()
        if any(b[0] < a[1] for a, b in zip(normalized_busy, normalized_busy[1:])):
            raise ScenarioValidationError(f'Overlapping busy intervals on {rid}')
        resource_map[rid] = {'windows': normalized, 'busyIntervals': normalized_busy,
                             'kind': str(res.get('kind', 'OTHER'))}

    patients = _items(data, 'patients')
    patient_ids: set[str] = set()
    step_map: dict[tuple[str, str], dict] = {}
    for patient in patients:
        if not isinstance(patient, dict) or not isinstance(patient.get('id'), str) or not patient['id']:
            raise ScenarioValidationError('Patient requires nonempty id')
        pid = patient['id']
        if pid in patient_ids:
            raise ScenarioValidationError(f'Duplicate patient: {pid}')
        patient_ids.add(pid)
        arrive = _int(patient.get('arriveAtMinute'), f'{pid}.arriveAtMinute')
        if arrive >= horizon:
            raise ScenarioValidationError(f'Arrival outside horizon: {pid}')
        steps = _items(patient, 'steps')
        seen_ids: set[str] = set()
        for step in steps:
            if not isinstance(step, dict) or not isinstance(step.get('id'), str) or not step['id']:
                raise ScenarioValidationError(f'Step in {pid} requires id')
            step_id = step['id']
            if step_id in seen_ids:
                raise ScenarioValidationError(f'Duplicate step: {pid}/{step_id}')
            seen_ids.add(step_id)
            if not isinstance(step.get('serviceCode'), str) or not step['serviceCode']:
                raise ScenarioValidationError(f'Missing serviceCode: {pid}/{step_id}')
            _int(step.get('durationMinutes'), f'{pid}/{step_id}.durationMinutes', 1)
            _int(step.get('resultLagMinutes', 0), f'{pid}/{step_id}.resultLagMinutes')
            # Backwards compatible: old scenarios specify a primary resource and
            # fixed secondary resources. Operational-style scenarios choose a
            # validated *bundle* of resources (doctor + room, optionally device).
            if 'resourceBundles' in step:
                if 'allowedResourceIds' in step or 'requiredResourceIds' in step:
                    raise ScenarioValidationError(f'Mixed legacy and resourceBundles: {pid}/{step_id}')
                bundles = _items(step, 'resourceBundles')
                if len(bundles) > 30:
                    raise ScenarioValidationError(f'Too many resource bundles: {pid}/{step_id}')
                bundle_ids = set()
                for bundle in bundles:
                    if not isinstance(bundle, dict) or set(bundle) != {'id', 'resourceIds'}:
                        raise ScenarioValidationError(f'Invalid resource bundle structure: {pid}/{step_id}')
                    bid = bundle['id']
                    if not isinstance(bid, str) or not bid or bid in bundle_ids:
                        raise ScenarioValidationError(f'Duplicate/invalid bundle id: {pid}/{step_id}')
                    bundle_ids.add(bid)
                    ids = bundle['resourceIds']
                    if not isinstance(ids, list) or not (2 <= len(ids) <= 5) or \
                            not all(isinstance(rid, str) and rid in resource_map for rid in ids) or \
                            len(set(ids)) != len(ids):
                        raise ScenarioValidationError(f'Invalid bundle resourceIds: {pid}/{step_id}/{bid}')
                    # Every bundle must actually allocate ONE doctor and ONE room.
                    kinds = [resource_map[rid]['kind'] for rid in ids]
                    if kinds.count('DOCTOR') != 1 or kinds.count('ROOM') != 1:
                        raise ScenarioValidationError(f'Bundle requires exactly one DOCTOR and ROOM: {pid}/{step_id}/{bid}')
            else:
                allowed = _items(step, 'allowedResourceIds')
                if not all(isinstance(rid, str) for rid in allowed):
                    raise ScenarioValidationError(f'Invalid allowedResourceIds: {pid}/{step_id}')
                if len(set(allowed)) != len(allowed):
                    raise ScenarioValidationError(f'Duplicate allowedResourceIds: {pid}/{step_id}')
                if not all(isinstance(rid, str) and rid in resource_map for rid in allowed):
                    raise ScenarioValidationError(f'Unknown allowedResourceId: {pid}/{step_id}')
                required = step.get('requiredResourceIds', [])
                if not isinstance(required, list) or not all(isinstance(rid, str) and rid in resource_map for rid in required):
                    raise ScenarioValidationError(f'Invalid requiredResourceIds: {pid}/{step_id}')
                if len(set(required)) != len(required) or set(required).intersection(allowed):
                    raise ScenarioValidationError(f'Duplicate or ambiguous required resources: {pid}/{step_id}')
            depends = step.get('dependsOn', [])
            if not isinstance(depends, list) or not all(isinstance(x, str) for x in depends):
                raise ScenarioValidationError(f'Invalid dependsOn: {pid}/{step_id}')
            if len(set(depends)) != len(depends):
                raise ScenarioValidationError(f'Duplicate dependency: {pid}/{step_id}')
            step_map[(pid, step_id)] = step
        if len(seen_ids) > 30:
            raise ScenarioValidationError('Demo max 30 steps per patient')
        for step in steps:
            key = (pid, step['id'])
            for pre in step.get('dependsOn', []):
                if pre not in seen_ids or pre == step['id']:
                    raise ScenarioValidationError(f'Unknown or self-dependency: {key} -> {pre}')
        # Detect cycles before passing to solver.
        graph = {s['id']: s.get('dependsOn', []) for s in steps}
        states: dict[str, int] = {}
        def visit(node: str) -> None:
            if states.get(node) == 1:
                raise ScenarioValidationError(f'Cyclic dependency in {pid}')
            if states.get(node) == 2:
                return
            states[node] = 1
            for dep in graph[node]:
                visit(dep)
            states[node] = 2
        for node in graph:
            visit(node)
    if len(step_map) > 100:
        raise ScenarioValidationError('Demo max 100 steps')
    # Return transformed resources for trusted optimizer use; original scenario stays untouched.
    return {'scenarioId': sid, 'anchorLocal': data['anchorLocal'], 'horizonMinutes': horizon,
            'resources': resource_map, 'patients': patients, 'totalSteps': len(step_map)}


def optimize_journey(data: dict[str, Any], *, max_seconds: float = 10.0,
                     max_initial_wait_minutes: int | None = None) -> dict[str, Any]:
    """CP-SAT schedule. Optional hard cap on each patient's first-service wait.

    None preserves the Bài 9/11 formulation and output. A nonnegative integer
    bounds min(step.start) - patient.arrival, in minutes. Fairness study only.
    """
    parsed = validate_scenario(data)
    if not (0.1 <= float(max_seconds) <= 120):
        raise ValueError('max_seconds must be within [0.1, 120]')
    if max_initial_wait_minutes is not None and (
        type(max_initial_wait_minutes) is not int or max_initial_wait_minutes < 0
    ):
        raise ValueError('max_initial_wait_minutes must be a nonnegative integer or None')
    try:
        from ortools.sat.python import cp_model
    except ImportError as exc:
        raise RuntimeError('OR-Tools is required: pip install -r requirements-optimization.txt') from exc

    horizon = parsed['horizonMinutes']
    model = cp_model.CpModel()
    allocated: dict[str, list] = defaultdict(list)
    # Existing appointments/in-service work occupy fixed intervals and cannot move.
    # This is a research constraint only; integration must validate these blocks
    # against S2 and S3 before any future live planning attempt.
    for rid, resource in parsed['resources'].items():
        for index, (lo, hi) in enumerate(resource['busyIntervals']):
            allocated[rid].append(model.new_interval_var(
                lo, hi - lo, hi, f'existing_busy_{rid}_{index}'))
    patient_intervals: dict[str, list] = defaultdict(list)
    interval_vars: dict[tuple[str, str], dict] = {}
    all_starts = []
    completion_vars = []
    total_wait_terms = []
    for patient in parsed['patients']:
        pid = patient['id']
        arrival = patient['arriveAtMinute']
        starts = []
        ends = []
        for step in patient['steps']:
            key = (pid, step['id'])
            duration = step['durationMinutes']
            start = model.new_int_var(arrival, horizon, f'start_{pid}_{step["id"]}')
            end = model.new_int_var(arrival, horizon, f'end_{pid}_{step["id"]}')
            model.add(end == start + duration)
            patient_interval = model.new_interval_var(start, duration, end, f'p_{pid}_{step["id"]}')
            patient_intervals[pid].append(patient_interval)
            assignments = []
            if 'resourceBundles' in step:
                # One reified choice reserves ALL resources in the selected
                # doctor/room bundle over exactly the same time interval.
                # Different bundles sharing a doctor or room cannot overlap.
                for bidx, bundle in enumerate(step['resourceBundles']):
                    selected = model.new_bool_var(f'bundle_{pid}_{step["id"]}_{bidx}')
                    bundle_feasible = True
                    for rid in bundle['resourceIds']:
                        windows = [(lo, hi) for lo, hi in parsed['resources'][rid]['windows']
                                   if hi - lo >= duration]
                        if not windows:
                            bundle_feasible = False
                            break
                    if not bundle_feasible:
                        model.add(selected == 0)
                    else:
                        for rid in bundle['resourceIds']:
                            allocated[rid].append(model.new_optional_interval_var(
                                start, duration, end, selected,
                                f'bundle_occupy_{pid}_{step["id"]}_{bidx}_{rid}'))
                            windows = [(lo, hi) for lo, hi in parsed['resources'][rid]['windows']
                                       if hi - lo >= duration]
                            selectors = []
                            for widx, (lo, hi) in enumerate(windows):
                                in_window = model.new_bool_var(
                                    f'bundle_window_{pid}_{step["id"]}_{bidx}_{rid}_{widx}')
                                model.add(start >= lo).only_enforce_if(in_window)
                                model.add(end <= hi).only_enforce_if(in_window)
                                selectors.append(in_window)
                            # If the bundle is chosen, exactly one window PER
                            # resource must contain the interval; otherwise zero.
                            model.add(sum(selectors) == selected)
                    assignments.append((bundle['id'], selected))
                model.add_exactly_one(use for _, use in assignments)
            else:
                for rid in step['allowedResourceIds']:
                    for widx, (lo, hi) in enumerate(parsed['resources'][rid]['windows']):
                        # Short windows cannot hold task even if timeline technically permits it.
                        if hi - lo < duration:
                            continue
                        use = model.new_bool_var(f'use_{pid}_{step["id"]}_{rid}_{widx}')
                        optional = model.new_optional_interval_var(start, duration, end, use,
                                         f'r_{pid}_{step["id"]}_{rid}_{widx}')
                        model.add(start >= lo).only_enforce_if(use)
                        model.add(end <= hi).only_enforce_if(use)
                        allocated[rid].append(optional)
                        assignments.append((rid, use))
                if assignments:
                    model.add_exactly_one(use for _, use in assignments)
                else:
                    return {'scenarioId': parsed['scenarioId'], 'status': 'INFEASIBLE',
                            'reason': f'No available resource window fits {pid}/{step["id"]}',
                            'syntheticDemoOnly': True, 'productionReady': False}
                for fixed_rid in step.get('requiredResourceIds', []):
                    # Simultaneous staff/room/device constraints: a fixed resource is
                    # occupied over the same step interval as the selected resource.
                    allocated[fixed_rid].append(patient_interval)
                    resource_windows = parsed['resources'][fixed_rid]['windows']
                    fixed_choices = []
                    for widx, (lo, hi) in enumerate(resource_windows):
                        if hi - lo < duration:
                            continue
                        choose = model.new_bool_var(f'fixed_{pid}_{step["id"]}_{fixed_rid}_{widx}')
                        model.add(start >= lo).only_enforce_if(choose)
                        model.add(end <= hi).only_enforce_if(choose)
                        fixed_choices.append(choose)
                    if fixed_choices:
                        model.add_exactly_one(fixed_choices)
                    else:
                        return {'scenarioId': parsed['scenarioId'], 'status': 'INFEASIBLE',
                                'reason': f'Required resource window cannot fit {pid}/{step["id"]}: {fixed_rid}',
                                'syntheticDemoOnly': True, 'productionReady': False}
            interval_vars[key] = {'start': start, 'end': end, 'assignments': assignments,
                                  'step': step, 'patient': pid}
            starts.append(start)
            ends.append(end)
        if max_initial_wait_minutes is not None:
            # Min of all step starts, not necessarily the first step in input order.
            first_start = model.new_int_var(arrival, horizon, f'first_service_{pid}')
            model.add_min_equality(first_start, starts)
            model.add(first_start - arrival <= max_initial_wait_minutes)
        patient_end = model.new_int_var(arrival, horizon, f'finish_{pid}')
        model.add_max_equality(patient_end, ends)
        completion_vars.append(patient_end - arrival)
        # Penalize overall time to finish and cumulative time occupied at appointments.
        total_wait_terms.extend(start - arrival for start in starts)
    for rid, slots in allocated.items():
        model.add_no_overlap(slots)
    for pid, intervals in patient_intervals.items():
        model.add_no_overlap(intervals)
    for patient in parsed['patients']:
        pid = patient['id']
        for step in patient['steps']:
            target = interval_vars[(pid, step['id'])]['start']
            for prev_id in step.get('dependsOn', []):
                prev = interval_vars[(pid, prev_id)]
                model.add(target >= prev['end'] + prev['step'].get('resultLagMinutes', 0))
    # Objective: sum patient journey time (prioritized), then sum starts for tighter schedules.
    # This is a research objective, not an approved medical fairness policy.
    model.minimize(100 * sum(completion_vars) + sum(total_wait_terms))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = float(max_seconds)
    solver.parameters.num_search_workers = 1
    solver.parameters.random_seed = 0
    status = solver.solve(model)
    name = solver.status_name(status)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return {'scenarioId': parsed['scenarioId'], 'status': name,
                'reason': 'No feasible schedule found' if name == 'INFEASIBLE' else 'Time limit/no solution; not proven infeasible',
                'syntheticDemoOnly': True, 'productionReady': False}
    schedule = []
    by_patient = defaultdict(list)
    for patient in parsed['patients']:
        for step in patient['steps']:
            info = interval_vars[(patient['id'], step['id'])]
            assigned = [rid for rid, used in info['assignments'] if solver.value(used)]
            if len(assigned) != 1:
                raise AssertionError('Expected exactly one selected resource')
            start = solver.value(info['start'])
            end = solver.value(info['end'])
            if 'resourceBundles' in step:
                bundle = next(b for b in step['resourceBundles'] if b['id'] == assigned[0])
                resource_id = next(rid for rid in bundle['resourceIds']
                                   if parsed['resources'][rid]['kind'] == 'DOCTOR')
            else:
                bundle = None
                resource_id = assigned[0]
            item = {'patientId': patient['id'], 'stepId': step['id'],
                    'serviceCode': step['serviceCode'], 'resourceId': resource_id,
                    'startMinute': start, 'endMinute': end,
                    'durationMinutes': step['durationMinutes'],
                    'requiredResourceIds': step.get('requiredResourceIds', []),
                    'resultLagMinutes': step.get('resultLagMinutes', 0)}
            if bundle is not None:
                item['resourceBundleId'] = bundle['id']
                item['resourceIds'] = list(bundle['resourceIds'])
            schedule.append(item)
            by_patient[patient['id']].append(item)
    schedule.sort(key=lambda s: (s['startMinute'], s['patientId'], s['stepId']))
    patients_stats = []
    for p in parsed['patients']:
        events = by_patient[p['id']]
        # Duration spent in steps plus waiting; result delay included only if it blocks further steps.
        start = min(x['startMinute'] for x in events)
        finish = max(x['endMinute'] for x in events)
        patients_stats.append({'patientId': p['id'], 'arriveAtMinute': p['arriveAtMinute'],
            'firstServiceMinute': start, 'finishMinute': finish,
            'journeyMinutes': finish-p['arriveAtMinute'],
            'initialWaitMinutes': start-p['arriveAtMinute'],
            'nonServiceMinutes': finish-p['arriveAtMinute']-sum(x['durationMinutes'] for x in events)})
    result = {'scenarioId': parsed['scenarioId'], 'anchorLocal': parsed['anchorLocal'],
              'status': name, 'objectiveValue': solver.objective_value,
              'bestObjectiveBound': solver.best_objective_bound,
              'numPatients': len(parsed['patients']), 'numSteps': len(schedule),
              'schedule': schedule, 'patientMetrics': patients_stats,
              'summary': {'meanJourneyMinutes': round(sum(s['journeyMinutes'] for s in patients_stats)/len(patients_stats),2),
                          'totalJourneyMinutes': sum(s['journeyMinutes'] for s in patients_stats),
                          'meanInitialWaitMinutes': round(sum(s['initialWaitMinutes'] for s in patients_stats)/len(patients_stats),2),
                          'makespanMinute': max(x['endMinute'] for x in schedule)},
              'syntheticDemoOnly': True, 'productionReady': False,
              'note': 'Research-only; no MongoDB write, no S2 booking, no clinical approval.'}
    verify_solution(data, result)
    if max_initial_wait_minutes is not None:
        observed = max(row['initialWaitMinutes'] for row in patients_stats)
        if observed > max_initial_wait_minutes:
            raise AssertionError('Fairness cap violated by returned schedule')
        result['fairnessConstraint'] = {
            'kind': 'MAX_INITIAL_WAIT_HARD_CAP',
            'maxInitialWaitMinutes': max_initial_wait_minutes,
            'observedMaxInitialWaitMinutes': observed,
        }
    return result


def verify_solution(data: dict, result: dict) -> None:
    """Independent structural checks of a returned schedule; raises if constraints broken."""
    parsed = validate_scenario(data)
    if result['status'] not in ('OPTIMAL', 'FEASIBLE'):
        return
    events = result['schedule']
    by_key: dict[tuple[str, str], dict] = {}
    per_resource: dict[str, list] = defaultdict(list)
    per_patient: dict[str, list] = defaultdict(list)
    origins = {p['id']:p for p in parsed['patients']}
    total_expected = sum(len(p['steps']) for p in parsed['patients'])
    assert len(events) == total_expected
    for evt in events:
        pid, sid, rid = evt['patientId'], evt['stepId'], evt['resourceId']
        key = (pid, sid)
        assert key not in by_key and pid in origins
        step = next(s for s in origins[pid]['steps'] if s['id'] == sid)
        if 'resourceBundles' in step:
            bundle = next((b for b in step['resourceBundles']
                           if b['id'] == evt.get('resourceBundleId')), None)
            assert bundle is not None
            assert evt.get('resourceIds') == bundle['resourceIds']
            assert evt.get('requiredResourceIds') == []
            doctors = [x for x in bundle['resourceIds']
                       if parsed['resources'][x]['kind'] == 'DOCTOR']
            assert doctors == [rid]
            reserved = bundle['resourceIds']
        else:
            assert 'resourceBundleId' not in evt and 'resourceIds' not in evt
            assert rid in step['allowedResourceIds']
            assert evt['requiredResourceIds'] == step.get('requiredResourceIds', [])
            reserved = [rid, *step.get('requiredResourceIds', [])]
        assert evt['startMinute'] >= origins[pid]['arriveAtMinute']
        assert evt['endMinute'] - evt['startMinute'] == step['durationMinutes']
        for reserved_rid in reserved:
            assert any(evt['startMinute'] >= lo and evt['endMinute'] <= hi
                       for lo,hi in parsed['resources'][reserved_rid]['windows'])
            per_resource[reserved_rid].append(evt)
        by_key[key] = evt
        per_patient[pid].append(evt)
    # The returned plan may not overlap either newly planned events OR the
    # immutable occupied intervals from the input (do not trust solver alone).
    for rid, resource in parsed['resources'].items():
        for event in per_resource[rid]:
            assert all(event['endMinute'] <= lo or hi <= event['startMinute']
                       for lo, hi in resource['busyIntervals'])
    for events_for_id in list(per_resource.values()) + list(per_patient.values()):
        ordered = sorted(events_for_id, key=lambda e:e['startMinute'])
        assert all(prev['endMinute'] <= cur['startMinute'] for prev,cur in zip(ordered,ordered[1:]))
    for patient in parsed['patients']:
        for step in patient['steps']:
            item = by_key[(patient['id'],step['id'])]
            for dep in step.get('dependsOn', []):
                before = by_key[(patient['id'],dep)]
                before_step = next(x for x in patient['steps'] if x['id']==dep)
                assert item['startMinute'] >= before['endMinute']+before_step.get('resultLagMinutes',0)
