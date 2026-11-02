"""Bài 13: auditable, conservative ML -> synthetic scheduling input adapter.

Research only. The examined model predicts duration at *arrival*, and the
result-release model predicts lag at *performedAt*. Neither is a validated
booking-time forecast. This module never writes S2 or MongoDB.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from copy import deepcopy
from datetime import datetime, timedelta
from math import ceil, isfinite
from pathlib import Path
import json
import re
from typing import Any

import joblib
import pandas as pd

from shms_ai_training.regression import TASKS
from shms_ai_optimization.journey import validate_scenario, verify_solution

TASK_BY_NAME = {task.name: task for task in TASKS}


def load_regression_artifacts(root: Path, snapshot: str) -> dict[str, dict]:
    """Load existing joblib models from the user's trusted, local experiment only."""
    if not re.fullmatch(r'[a-zA-Z0-9_-]+', snapshot):
        raise ValueError('Invalid snapshot identifier')
    parent = root / 'artifacts' / 'regression' / f'{snapshot}_experiment_v1'
    result: dict[str, dict] = {}
    for name, task in TASK_BY_NAME.items():
        folder = parent / name
        model_path, metrics_path = folder / 'model.joblib', folder / 'metrics.json'
        if not model_path.is_file() or not metrics_path.is_file():
            raise FileNotFoundError(f'Missing regression artifact for {name}: {folder}')
        metrics = json.loads(metrics_path.read_text(encoding='utf-8'))
        if (metrics.get('task') != name or
            metrics.get('featureColumns') != task.features or
            metrics.get('predictionAtColumn') != task.time_column or
            metrics.get('productionReady') is not False or
            metrics.get('syntheticDemoOnly') is not True):
            raise ValueError(f'Invalid training metadata for {name}; refusing to infer')
        # Important: joblib (pickle) is trusted-code loading; NEVER load untrusted models.
        model = joblib.load(model_path)
        if not hasattr(model, 'predict'):
            raise ValueError(f'Artifact is not a predictor: {name}')
        categories = fitted_categories(model, task)
        result[name] = {'model': model, 'metrics': metrics, 'task': task,
                        'categories': categories, 'path': str(model_path)}
    return result


def fitted_categories(model: Any, task: Any) -> dict[str, list[str]]:
    """Read the actual fitted OneHotEncoder vocab; reject silent unknown categories."""
    try:
        preprocessor = model.named_steps['prep']
        onehot = preprocessor.named_transformers_['cat'].named_steps['onehot']
        categories = onehot.categories_
    except (AttributeError, KeyError, TypeError) as exc:
        raise ValueError(f'Cannot inspect fitted categorical vocab for {task.name}') from exc
    if len(categories) != len(task.categorical):
        raise ValueError(f'Categorical vocabulary shape mismatch: {task.name}')
    return {field: [str(x) for x in items] for field, items in zip(task.categorical, categories)}


def load_explicit_map(path: Path | None) -> dict[str, dict[str, str]]:
    if path is None:
        return {name: {} for name in TASK_BY_NAME}
    obj = json.loads(path.read_text(encoding='utf-8'))
    if not isinstance(obj, dict) or set(obj) != set(TASK_BY_NAME):
        raise ValueError('Mapping must contain only examination_duration and result_release')
    for taskname, mapping in obj.items():
        if not isinstance(mapping, dict) or not all(isinstance(k, str) and k and isinstance(v, str) and v
                                                     for k, v in mapping.items()):
            raise ValueError(f'Invalid mapping for {taskname}')
    return obj


def planned_local_time(anchor_local: str, offset_min: int) -> datetime:
    anchor = datetime.fromisoformat(anchor_local)
    if anchor.tzinfo is None or anchor.utcoffset() is None:
        raise ValueError('Missing timezone offset')
    if not isinstance(offset_min, int) or offset_min < 0:
        raise ValueError('Offset must be nonnegative minutes')
    return anchor + timedelta(minutes=offset_min)


def predict_minutes(bundle: dict, fields: dict, *, buffer: int = 0, minimum: int = 1,
                    maximum: int = 240) -> int:
    """Raises on unsafe/out-of-vocabulary input; adapter catches and uses fallback."""
    if type(buffer) is not int or buffer < 0 or buffer > 120:
        raise ValueError('Invalid nonnegative buffer')
    task = bundle['task']
    if set(fields) != set(task.features):
        raise ValueError(f'Feature shape mismatch for {task.name}')
    for field, choices in bundle['categories'].items():
        if fields[field] not in choices:
            raise ValueError(f'Unknown model category {field}={fields[field]}')
    result = bundle['model'].predict(pd.DataFrame([{name: fields[name] for name in task.features}]))
    value = float(result[0])
    if not isfinite(value) or value <= 0 or value > maximum:
        raise ValueError(f'Unsafe model output: {value}')
    return max(minimum, min(maximum, ceil(value) + buffer))


def build_assisted_scenario(
    baseline: dict, models: dict[str, dict], explicit_map: dict[str, dict[str, str]],
    *, priority_proxy: str | None = None,
    fcfs_reference: dict | None = None, enable_future_cls_proxy: bool = False,
    duration_buffer: int = 0, result_buffer: int = 0,
) -> tuple[dict, dict]:
    """Make a NEW research scenario and item-level provenance. No mutation or booking.

    Priority proxy must be expressly supplied (never guessed). Diagnostic time is
    available only after 'performedAt'; an FCFS end proxy requires a separate opt-in.
    All unsupported services/contexts preserve the scenario's original values.
    """
    validate_scenario(baseline)
    if not isinstance(explicit_map, dict) or any(k not in explicit_map for k in TASK_BY_NAME):
        raise ValueError('Missing explicit service mapping')
    if type(duration_buffer) is not int or not 0 <= duration_buffer <= 120:
        raise ValueError('Invalid duration_buffer')
    if type(result_buffer) is not int or not 0 <= result_buffer <= 120:
        raise ValueError('Invalid result_buffer')
    result = deepcopy(baseline)
    if enable_future_cls_proxy and (fcfs_reference is None or fcfs_reference.get('status') != 'FEASIBLE'):
        raise ValueError('A feasible reference schedule is required for future CLS proxy')
    if fcfs_reference is not None:
        verify_solution(baseline, fcfs_reference)
    reference_steps = {(s['patientId'], s['stepId']): s for s in (fcfs_reference or {}).get('schedule', [])}
    audit: list[dict] = []
    counts = Counter({"predicted": 0, "fallback": 0})
    for patient in result['patients']:
        for step in patient['steps']:
            pid, sid = patient['id'], step['id']
            use_exam = step['serviceCode'] in explicit_map['examination_duration']
            use_cls = step.get('resultLagMinutes', 0) > 0 and step['serviceCode'] in explicit_map['result_release']
            for taskname, is_candidate, field, buffer in (
                ('examination_duration', use_exam, 'durationMinutes', duration_buffer),
                ('result_release', use_cls, 'resultLagMinutes', result_buffer),
            ):
                before = step.get(field, 0)
                record = {'patientId': pid, 'stepId': sid, 'task': taskname, 'field': field,
                          'originalMinutes': before, 'predictedMinutes': None,
                          'usedMinutes': before, 'source': 'scenario_fallback', 'reason': None}
                if not is_candidate:
                    record['reason'] = 'no_explicit_service_mapping_or_no_result_lag'
                else:
                    bundle = models.get(taskname)
                    if bundle is None:
                        record['reason'] = 'artifact_unavailable'
                    else:
                        service = explicit_map[taskname][step['serviceCode']]
                        if service not in bundle['categories'].get('service_code', []):
                            record['reason'] = 'mapped_service_unknown_to_model'
                        elif taskname == 'examination_duration' and priority_proxy is None:
                            record['reason'] = 'priority_class_missing_requires_explicit_proxy'
                        elif taskname == 'result_release' and not enable_future_cls_proxy:
                            record['reason'] = 'performedAt_not_known_at_planning_time'
                        else:
                            if taskname == 'examination_duration':
                                time = planned_local_time(baseline['anchorLocal'], patient['arriveAtMinute'])
                                fields = {'arrival_hour_local': time.hour,
                                          'arrival_weekday_local': time.weekday(),
                                          'priority_class': priority_proxy, 'service_code': service}
                                context = 'planned_arrival_proxy_not_observed_arrival'
                            else:
                                original_step = reference_steps.get((pid, sid))
                                if original_step is None:
                                    record['reason'] = 'missing_fcfs_reference_step'
                                    audit.append(record)
                                    counts['fallback'] += 1
                                    continue
                                time = planned_local_time(baseline['anchorLocal'], original_step['endMinute'])
                                fields = {'performed_hour_local': time.hour,
                                          'performed_weekday_local': time.weekday(),
                                          'service_code': service}
                                context = 'FCFS_step_end_proxy_NOT_observed_performedAt'
                            try:
                                minutes = predict_minutes(bundle, fields, buffer=buffer)
                                step[field] = minutes
                                record['predictedMinutes'] = minutes
                                record['usedMinutes'] = minutes
                                record['source'] = 'model_proxy'
                                record['featureContext'] = context
                                record['features'] = fields
                            except (ValueError, KeyError, IndexError, TypeError) as exc:
                                record['reason'] = f'prediction_rejected: {str(exc)[:150]}'
                audit.append(record)
                counts['predicted' if record['source'] == 'model_proxy' else 'fallback'] += 1
    validate_scenario(result)
    return result, {
        'changes': audit, 'counts': dict(counts),
        'syntheticDemoOnly': True, 'productionReady': False,
        'predictionContext': 'Scenario planning proxies; not a real-time clinical/booking-time inference',
        'modelCoverageWarning': 'Out-of-vocabulary and missing context ALWAYS fall back to original scenario',
    }


def fixed_start_realization_audit(true_scenario: dict, planned: dict) -> dict:
    """Evaluate a plan using original synthetic durations at SAME start times.

    This is a fixed-start stress test, not a faithful live discrete-event simulation.
    Checks actual occupancy and dependency gates without silently rescheduling.
    """
    parsed = validate_scenario(true_scenario)
    if planned.get('status') not in ('OPTIMAL', 'FEASIBLE'):
        return {'checked': False, 'reason': f'plan_status_{planned.get("status")}',
                'syntheticDemoOnly': True}
    by_step = {(p['id'], s['id']): s for p in parsed['patients'] for s in p['steps']}
    planned_events = planned['schedule']
    events = {}
    all_intervals: dict[str, list[tuple[int,int,str]]] = defaultdict(list)
    window_violations = 0
    for evt in planned_events:
        pid, sid = evt['patientId'], evt['stepId']
        key = (pid, sid)
        if key not in by_step or key in events:
            raise ValueError('Unexpected or duplicate planned step')
        start = evt['startMinute']
        actual_end = start + by_step[key]['durationMinutes']
        used_resources = [evt['resourceId'], *by_step[key].get('requiredResourceIds', [])]
        for rid in used_resources:
            if not any(start >= lo and actual_end <= hi for lo, hi in parsed['resources'][rid]['windows']):
                window_violations += 1
            all_intervals['resource:' + rid].append((start, actual_end, f'{pid}/{sid}'))
        all_intervals['patient:' + pid].append((start, actual_end, f'{pid}/{sid}'))
        events[key] = (start, actual_end)
    if len(events) != len(by_step):
        raise ValueError('Plan omitted steps')
    overlap_pairs = 0
    for group in all_intervals.values():
        ordered = sorted(group)
        for i, (left, right, _) in enumerate(ordered):
            overlap_pairs += sum(other_left < right for other_left, _, _ in ordered[i+1:])
    violated_gates = 0
    for p in parsed['patients']:
        for s in p['steps']:
            start, _ = events[(p['id'], s['id'])]
            for dep in s.get('dependsOn', []):
                prev_end = events[(p['id'], dep)][1]
                lag = by_step[(p['id'], dep)].get('resultLagMinutes', 0)
                if start < prev_end + lag:
                    violated_gates += 1
    return {'checked': True, 'resourceOrPatientOverlapPairs': overlap_pairs,
            'resourceWindowViolations': window_violations,
            'precedenceOrResultGateViolations': violated_gates,
            'anyViolation': bool(overlap_pairs or window_violations or violated_gates),
            'syntheticDemoOnly': True,
            'interpretation': 'Fixed-start what-if using scenario durations, NOT executed SHMS plan'}
