"""Bài 16B: fail-closed research recovery *advice* from a Bài 16A JSON report.

This module does NOT run a scheduler, change policies, modify bookings, or write
patient/service data. Snapshot evidence is local synthetic data only.

Direct occupancy lower bounds are conservative: absence of proof != feasibility.
"""
from __future__ import annotations

from typing import Any


class RecoveryReportError(ValueError):
    """Malformed or unsupported report; do not silently invent recommendations."""


def _nonnegative_int(value: Any, description: str) -> int:
    if type(value) is not int or value < 0:
        raise RecoveryReportError(f'{description}: expected nonnegative integer')
    return value


def _occupied_until(occupied: dict, resource_id: str, now: int) -> int:
    data = occupied.get(resource_id, [])
    if not isinstance(data, list):
        raise RecoveryReportError(f'Invalid occupied resource: {resource_id}')
    ends = []
    for occ in data:
        if not isinstance(occ, dict):
            raise RecoveryReportError(f'Invalid occupied entry: {resource_id}')
        end = _nonnegative_int(occ.get('knownEndMinute'), 'knownEndMinute')
        if end > now:
            ends.append(end)
    return max([now, *ends])


def _optimistic_root_start(step: dict, occupied: dict, now: int) -> tuple[int, str]:
    """Snapshot only; excludes later commitments and availability windows.

    Lower bound is valid for a pending independent root step needing one
    selectable primary resource plus *all* fixed resources simultaneously.
    """
    allowed = step.get('allowedResourceIds')
    required = step.get('requiredResourceIds')
    if (not isinstance(allowed, list) or not allowed or
            not all(isinstance(x, str) and x for x in allowed) or
            not isinstance(required, list) or
            not all(isinstance(x, str) and x for x in required)):
        raise RecoveryReportError('Invalid pending-step resources')
    required_end = max([now, *(_occupied_until(occupied, rid, now) for rid in required)])
    starts = [(max(required_end, _occupied_until(occupied, rid, now)), rid) for rid in allowed]
    return min(starts, key=lambda item: (item[0], item[1]))


def diagnose_wait_bound(diagnostic: dict[str, Any]) -> dict[str, Any]:
    """Prove a lower bound for first service using only frozen occupancy.

    Every unstarted patient can choose among *root* steps. Since the patient
    must perform one root step before any dependent step, the minimum of their
    optimistic availability is a safe lower bound. This doesn't prove overall
    feasibility (other jobs, windows, results may force further delay).
    """
    if not isinstance(diagnostic, dict):
        raise RecoveryReportError('Missing failureDiagnosis')
    now = _nonnegative_int(diagnostic.get('atMinute'), 'atMinute')
    cap = _nonnegative_int(diagnostic.get('fairnessCapMinutes'), 'fairnessCapMinutes')
    pending = diagnostic.get('pendingSteps')
    occupied = diagnostic.get('occupiedResourcesNow')
    if not isinstance(pending, list) or not isinstance(occupied, dict):
        raise RecoveryReportError('Missing pending steps or occupied resources')

    per_patient: dict[str, list[dict]] = {}
    for step in pending:
        if not isinstance(step, dict):
            raise RecoveryReportError('Invalid pending step')
        pid = step.get('patientId')
        if not isinstance(pid, str) or not pid:
            raise RecoveryReportError('Invalid patient id')
        per_patient.setdefault(pid, []).append(step)

    evidence = []
    for pid, steps in sorted(per_patient.items()):
        statuses = [s.get('patientAlreadyStarted') for s in steps]
        if any(type(v) is not bool for v in statuses) or len(set(statuses)) != 1:
            raise RecoveryReportError(f'Inconsistent started status for {pid}')
        if statuses[0]:
            continue
        deadlines = {s.get('firstServiceDeadlineMinuteIfUnstarted') for s in steps}
        if len(deadlines) != 1:
            raise RecoveryReportError(f'Inconsistent deadline for {pid}')
        deadline = _nonnegative_int(next(iter(deadlines)), 'first service deadline')
        arrival = deadline - cap
        if arrival < 0 or arrival > now:
            raise RecoveryReportError(f'Invalid inferred arrival for {pid}')
        roots = []
        for step in steps:
            depends = step.get('dependsOn')
            if not isinstance(depends, list) or not all(isinstance(dep, str) for dep in depends):
                raise RecoveryReportError('Invalid step dependencies')
            if depends:
                continue
            bound, primary = _optimistic_root_start(step, occupied, now)
            roots.append((max(arrival, bound), step.get('stepId'), primary))
        if not roots:
            raise RecoveryReportError(f'Unstarted patient has no root step: {pid}')
        start, sid, primary = min(roots, key=lambda x: (x[0], str(x[1]), x[2]))
        if not isinstance(sid, str):
            raise RecoveryReportError('Missing step id')
        evidence.append({
            'patientId': pid,
            'firstStepIdForOptimisticBound': sid,
            'possiblePrimaryResourceForBound': primary,
            'arriveAtMinute': arrival,
            'firstServiceDeadlineMinute': deadline,
            'earliestFirstServiceMinuteLowerBound': start,
            'minimumInitialWaitMinutesLowerBound': start-arrival,
            'minimumExcessWaitMinutesLowerBound': max(0, start-deadline),
            'deadlineProvablyMissedFromFrozenOccupancy': start > deadline,
        })

    witness = diagnostic.get('uncappedProbe', {})
    if not isinstance(witness, dict):
        raise RecoveryReportError('Invalid uncappedProbe')
    status = witness.get('status', 'UNKNOWN')
    if status not in ('OPTIMAL', 'FEASIBLE', 'INFEASIBLE', 'UNKNOWN'):
        raise RecoveryReportError('Unknown uncapped probe status')
    witness_wait = None
    if status in ('OPTIMAL', 'FEASIBLE'):
        witness_wait = _nonnegative_int(witness.get('witnessMaxInitialWaitMinutes'), 'witness wait')
    lower_extra = max((x['minimumExcessWaitMinutesLowerBound'] for x in evidence), default=0)
    witness_extra = max(0, witness_wait-cap) if witness_wait is not None else None
    exact_min_extra = (lower_extra if status in ('OPTIMAL', 'FEASIBLE')
                       and lower_extra == witness_extra and lower_extra > 0 else None)
    return {
        'atMinute': now,
        'fairnessCapMinutes': cap,
        'unstartedPatientBounds': evidence,
        'provableAdditionalWaitAllowanceLowerBoundMinutes': lower_extra,
        'uncappedWitnessAdditionalWaitAllowanceMinutes': witness_extra,
        'exactMinimumAdditionalAllowanceForFrozenSnapshotMinutes': exact_min_extra,
        'uncappedProbeStatus': status,
        'boundScope': 'Frozen occupancy at event time only; ignores future windows and other pending jobs',
    }


def build_recovery_advice(report: dict[str, Any]) -> dict[str, Any]:
    """Extract recommendations from explicit failures; no live actions."""
    if not isinstance(report, dict) or report.get('syntheticDemoOnly') is not True or report.get('productionReady') is not False:
        raise RecoveryReportError('Expected synthetic-only nonproduction Bài 16A report')
    scenario_id = report.get('scenarioId')
    if not isinstance(scenario_id, str) or not scenario_id:
        raise RecoveryReportError('Missing scenarioId')
    realizations = report.get('realizations')
    if not isinstance(realizations, list) or not realizations:
        raise RecoveryReportError('Missing realizations')
    cases = []
    for realization in realizations:
        if not isinstance(realization, dict) or not isinstance(realization.get('methods'), dict):
            raise RecoveryReportError('Malformed realization')
        factor = realization.get('durationMultiplier')
        if type(factor) not in (float, int) or not 1.0 <= factor <= 2.0:
            raise RecoveryReportError('Invalid realization multiplier')
        for method, entry in sorted(realization['methods'].items()):
            if not isinstance(entry, dict) or not isinstance(entry.get('rolling'), dict):
                raise RecoveryReportError('Malformed rolling method')
            rolling = entry['rolling']
            if rolling.get('status') not in ('REPLAN_INFEASIBLE', 'REPLAN_UNKNOWN', 'COMPLETE', 'REPLAN_LIMIT', 'UNSCHEDULED', 'REALIZED_CONSTRAINT_VIOLATION'):
                raise RecoveryReportError('Unknown rolling status')
            events = rolling.get('replanEvents')
            if not isinstance(events, list):
                raise RecoveryReportError('Missing replanEvents')
            for event in events:
                if not isinstance(event, dict):
                    raise RecoveryReportError('Malformed replan event')
                diag = event.get('failureDiagnosis')
                if diag is None:
                    continue
                if rolling.get('status') != 'REPLAN_INFEASIBLE' or event.get('status') != 'INFEASIBLE':
                    raise RecoveryReportError('Diagnosis outside proven infeasible replan')
                if event.get('atMinute') != diag.get('atMinute'):
                    raise RecoveryReportError('Diagnosis/event time mismatch')
                evidence = diagnose_wait_bound(diag)
                uncapped_feasible = evidence['uncappedProbeStatus'] in ('OPTIMAL', 'FEASIBLE')
                options = [
                    {'id': 'HOLD_AND_ESCALATE', 'classification': 'MANUAL_REVIEW_REQUIRED',
                     'description': 'Do not issue/modify patient bookings. Route this failure to authorized scheduling staff.',
                     'automaticActionPermitted': False},
                    {'id': 'CHECK_ALTERNATE_RESOURCES_OR_SLOT', 'classification': 'NOT_EVALUATED',
                     'description': 'Staff may check a different appointment window or an actually available compatible resource in S2; none is asserted here.',
                     'automaticActionPermitted': False},
                ]
                if uncapped_feasible:
                    options.append({
                        'id': 'POLICY_EXCEPTION_REQUIRES_APPROVAL',
                        'classification': 'DIAGNOSTIC_WITNESS_NOT_APPROVAL',
                        'description': 'An uncapped snapshot witness exists. Any change to waiting-time limits would require an approved policy and explicit staff decision.',
                        'witnessAdditionalWaitAllowanceMinutes': evidence['uncappedWitnessAdditionalWaitAllowanceMinutes'],
                        'automaticActionPermitted': False,
                    })
                cases.append({
                    'method': method, 'durationMultiplier': factor,
                    'originalFailureStatus': rolling['status'],
                    'reason': rolling.get('reason'),
                    'evidence': evidence, 'advisoryOptions': options,
                })
    return {
        'scenarioId': scenario_id,
        'cases': cases,
        'numDiagnosedFailures': len(cases),
        'source': 'Bài 16A failureDiagnosis; report-only analysis',
        'syntheticDemoOnly': True, 'productionReady': False,
        'automaticallyChangeCap': False, 'automaticallyWriteS2': False,
        'automaticallyApproveSlotOrResource': False,
        'warning': 'This is a decision-support explanation, not a recovery schedule or an operational approval.',
    }
