"""Bài 16B independent read-only advisory tests (no OR-Tools needed)."""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from copy import deepcopy
import unittest

from shms_ai_optimization.recovery_advice import (
    RecoveryReportError, build_recovery_advice, diagnose_wait_bound,
)


def diagnosis():
    return {
        'atMinute': 61, 'fairnessCapMinutes': 40,
        'pendingSteps': [
            {'patientId': 'P02', 'stepId': 'lab', 'patientAlreadyStarted': False,
             'firstServiceDeadlineMinuteIfUnstarted': 65, 'dependsOn': [],
             'allowedResourceIds': ['LAB_ROOM'], 'requiredResourceIds': []},
            {'patientId': 'P02', 'stepId': 'ent', 'patientAlreadyStarted': False,
             'firstServiceDeadlineMinuteIfUnstarted': 65, 'dependsOn': ['lab'],
             'allowedResourceIds': ['ENT_A', 'ENT_B'], 'requiredResourceIds': ['ENT_ROOM']},
            {'patientId': 'P01', 'stepId': 'ent', 'patientAlreadyStarted': True,
             'firstServiceDeadlineMinuteIfUnstarted': None, 'dependsOn': ['lab'],
             'allowedResourceIds': ['ENT_A'], 'requiredResourceIds': ['ENT_ROOM']},
        ],
        'occupiedResourcesNow': {
            'LAB_ROOM': [{'patientId': 'P01', 'stepId': 'lab', 'knownEndMinute': 67}],
            'ENT_B': [{'patientId': 'P05', 'stepId': 'ent', 'knownEndMinute': 89}],
            'ENT_ROOM': [{'patientId': 'P05', 'stepId': 'ent', 'knownEndMinute': 89}],
        },
        'uncappedProbe': {'status': 'OPTIMAL', 'witnessMaxInitialWaitMinutes': 42},
    }


def report():
    d = diagnosis()
    return {'scenarioId': 'B11_L06_R01', 'syntheticDemoOnly': True, 'productionReady': False,
            'realizations': [{'durationMultiplier': 1.3,
                              'methods': {'original': {
                                  'rolling': {'status': 'REPLAN_INFEASIBLE', 'reason': 'No residual schedule',
                                              'replanEvents': [{'atMinute': 61, 'status': 'INFEASIBLE',
                                                                'failureDiagnosis': d}]}}}}]}


class TestWaitBounds(unittest.TestCase):
    def test_p02_direct_block(self):
        evidence = diagnose_wait_bound(diagnosis())
        p02 = evidence['unstartedPatientBounds'][0]
        self.assertEqual(p02['patientId'], 'P02')
        self.assertEqual(p02['firstStepIdForOptimisticBound'], 'lab')
        self.assertEqual(p02['arriveAtMinute'], 25)
        self.assertEqual(p02['firstServiceDeadlineMinute'], 65)
        self.assertEqual(p02['earliestFirstServiceMinuteLowerBound'], 67)
        self.assertEqual(p02['minimumInitialWaitMinutesLowerBound'], 42)
        self.assertEqual(p02['minimumExcessWaitMinutesLowerBound'], 2)
        self.assertTrue(p02['deadlineProvablyMissedFromFrozenOccupancy'])
        self.assertEqual(evidence['exactMinimumAdditionalAllowanceForFrozenSnapshotMinutes'], 2)

    def test_alternative_free_root_prevents_false_positive(self):
        d = diagnosis()
        d['pendingSteps'].insert(0, {'patientId': 'P02', 'stepId': 'quick', 'patientAlreadyStarted': False,
                                     'firstServiceDeadlineMinuteIfUnstarted': 65, 'dependsOn': [],
                                     'allowedResourceIds': ['NURSE'], 'requiredResourceIds': []})
        result = diagnose_wait_bound(d)
        self.assertEqual(result['unstartedPatientBounds'][0]['minimumExcessWaitMinutesLowerBound'], 0)
        self.assertIsNone(result['exactMinimumAdditionalAllowanceForFrozenSnapshotMinutes'])

    def test_multiple_primary_resources_and_required(self):
        d = diagnosis()
        d['pendingSteps'][0]['allowedResourceIds'] = ['LAB_ROOM', 'SPARE_LAB']
        d['pendingSteps'][0]['requiredResourceIds'] = ['SHARED_ROOM']
        d['occupiedResourcesNow']['SHARED_ROOM'] = [{'knownEndMinute': 66}]
        result = diagnose_wait_bound(d)
        self.assertEqual(result['unstartedPatientBounds'][0]['earliestFirstServiceMinuteLowerBound'], 66)
        self.assertEqual(result['unstartedPatientBounds'][0]['minimumExcessWaitMinutesLowerBound'], 1)
        self.assertIsNone(result['exactMinimumAdditionalAllowanceForFrozenSnapshotMinutes'])

    def test_unknown_uncapped_status_is_not_proof(self):
        d = diagnosis()
        d['uncappedProbe'] = {'status': 'UNKNOWN'}
        result = diagnose_wait_bound(d)
        self.assertEqual(result['provableAdditionalWaitAllowanceLowerBoundMinutes'], 2)
        self.assertIsNone(result['uncappedWitnessAdditionalWaitAllowanceMinutes'])
        self.assertIsNone(result['exactMinimumAdditionalAllowanceForFrozenSnapshotMinutes'])

    def test_reject_inconsistent_deadline(self):
        d = diagnosis()
        d['pendingSteps'][1]['firstServiceDeadlineMinuteIfUnstarted'] = 99
        with self.assertRaises(RecoveryReportError):
            diagnose_wait_bound(d)

    def test_reject_bad_times(self):
        d = diagnosis()
        d['occupiedResourcesNow']['LAB_ROOM'][0]['knownEndMinute'] = -100
        with self.assertRaises(RecoveryReportError):
            diagnose_wait_bound(d)


class TestReportAdvice(unittest.TestCase):
    def test_advice_never_auto_acts(self):
        source = report()
        prior = deepcopy(source)
        output = build_recovery_advice(source)
        self.assertEqual(source, prior)
        self.assertEqual(output['numDiagnosedFailures'], 1)
        self.assertEqual(output['cases'][0]['evidence']['provableAdditionalWaitAllowanceLowerBoundMinutes'], 2)
        self.assertTrue(all(not item['automaticActionPermitted'] for item in output['cases'][0]['advisoryOptions']))
        self.assertFalse(output['automaticallyWriteS2'])
        self.assertFalse(output['automaticallyChangeCap'])

    def test_no_diagnosed_failures(self):
        source = report()
        source['realizations'][0]['methods']['original']['rolling'] = {
            'status': 'COMPLETE', 'replanEvents': []}
        result = build_recovery_advice(source)
        self.assertEqual(result['cases'], [])

    def test_reject_nonresearch_report(self):
        source = report()
        source['productionReady'] = True
        with self.assertRaises(RecoveryReportError):
            build_recovery_advice(source)

    def test_reject_mismatched_event_time(self):
        source = report()
        source['realizations'][0]['methods']['original']['rolling']['replanEvents'][0]['atMinute'] = 60
        with self.assertRaises(RecoveryReportError):
            build_recovery_advice(source)


if __name__ == '__main__':
    unittest.main()
