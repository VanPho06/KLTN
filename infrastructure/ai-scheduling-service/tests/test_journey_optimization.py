from __future__ import annotations

import copy
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))
from shms_ai_optimization.journey import (
    ScenarioValidationError, optimize_journey, validate_scenario, verify_solution,
)

try:
    from ortools.sat.python import cp_model
    HAS_ORTOOLS = True
except ImportError:
    HAS_ORTOOLS = False


def scenario(code):
    return json.loads((ROOT / 'scenarios' / 'journey' / f'{code}.json').read_text(encoding='utf8'))


class TestScenarioValidation(unittest.TestCase):
    def test_valid_scenarios(self):
        for code in ('BASIC_5', 'CONTENTION_6', 'RESULT_GATE_3', 'INFEASIBLE_WINDOW'):
            with self.subTest(code=code):
                self.assertEqual(validate_scenario(scenario(code))['scenarioId'], code)

    def test_duplicate_resource(self):
        s = scenario('BASIC_5')
        s['resources'].append(copy.deepcopy(s['resources'][0]))
        with self.assertRaises(ScenarioValidationError):
            validate_scenario(s)

    def test_missing_dependency(self):
        s = scenario('BASIC_5')
        s['patients'][0]['steps'][-1]['dependsOn'] = ['no_such_step']
        with self.assertRaises(ScenarioValidationError):
            validate_scenario(s)

    def test_cycle_rejected(self):
        s = scenario('BASIC_5')
        s['patients'][0]['steps'][0]['dependsOn'] = ['review']
        with self.assertRaises(ScenarioValidationError):
            validate_scenario(s)

    def test_duplicate_required_resource_rejected(self):
        s = scenario('CONTENTION_6')
        s['patients'][0]['steps'][0]['requiredResourceIds'].append('ENT_ROOM')
        with self.assertRaises(ScenarioValidationError):
            validate_scenario(s)

    def test_busy_intervals_are_validated_and_normalized(self):
        s = scenario('BUSY_2')
        parsed = validate_scenario(s)
        self.assertEqual(parsed['resources']['DOCTOR_GENERAL']['busyIntervals'], [(0, 15)])
        self.assertEqual(parsed['resources']['EXAM_ROOM_GENERAL']['busyIntervals'], [(0, 30)])
        s['resources'][0]['busyIntervals'].append({'start': 10, 'end': 35})
        with self.assertRaises(ScenarioValidationError):
            validate_scenario(s)

    def test_busy_intervals_reject_invalid_ranges(self):
        s = scenario('BUSY_2')
        for bad in ([{'start': 10, 'end': 10}], [{'start': True, 'end': 30}],
                    [{'start': 0, 'end': 241}], [{'start': 0, 'end': 20, 'other': 1}]):
            with self.subTest(value=bad):
                s['resources'][0]['busyIntervals'] = bad
                with self.assertRaises(ScenarioValidationError):
                    validate_scenario(s)

    def test_fcfs_respects_fixed_occupied_intervals(self):
        from shms_ai_optimization.fcfs import schedule_fcfs
        s = scenario('BUSY_2')
        result = schedule_fcfs(s)
        self.assertEqual(result['status'], 'FEASIBLE')
        self.assertEqual(result['schedule'][0]['startMinute'], 30)
        verify_solution(s, result)
        # Verify the primary resource's fixed occupancy independently.
        doctor_only = copy.deepcopy(s)
        doctor_only['resources'][0]['busyIntervals'] = [{'start': 0, 'end': 30}]
        doctor_only['resources'][1]['busyIntervals'] = []
        doctor_result = schedule_fcfs(doctor_only)
        self.assertEqual(doctor_result['schedule'][0]['startMinute'], 30)
        verify_solution(doctor_only, doctor_result)

    def test_independent_verification_rejects_overlap_with_busy_interval(self):
        from shms_ai_optimization.fcfs import schedule_fcfs
        s = scenario('BUSY_2')
        result = schedule_fcfs(s)
        tampered = copy.deepcopy(result)
        tampered['schedule'][0]['startMinute'] = 15
        tampered['schedule'][0]['endMinute'] = 35
        with self.assertRaises(AssertionError):
            verify_solution(s, tampered)

    def test_resource_bundles_fcfs_and_structure(self):
        from shms_ai_optimization.fcfs import schedule_fcfs
        s = scenario('RESOURCE_BUNDLE_2')
        self.assertEqual(validate_scenario(s)['scenarioId'], 'RESOURCE_BUNDLE_2')
        result = schedule_fcfs(s)
        self.assertEqual(result['status'], 'FEASIBLE')
        verify_solution(s, result)
        self.assertEqual(len(result['schedule']), 2)
        for event in result['schedule']:
            self.assertIn(event['resourceBundleId'], {'CARDIO_D1_R1', 'CARDIO_D2_R2'})
            self.assertEqual(len(event['resourceIds']), 2)
            if event['resourceBundleId'] == 'CARDIO_D1_R1':
                self.assertGreaterEqual(event['startMinute'], 25)
            else:
                self.assertGreaterEqual(event['startMinute'], 40)

    def test_resource_bundles_reject_ambiguity(self):
        s = scenario('RESOURCE_BUNDLE_2')
        step = s['patients'][0]['steps'][0]
        step['allowedResourceIds'] = ['D1']
        with self.assertRaises(ScenarioValidationError):
            validate_scenario(s)
        del step['allowedResourceIds']
        step['resourceBundles'][0]['resourceIds'] = ['D1', 'D2']
        with self.assertRaises(ScenarioValidationError):
            validate_scenario(s)

    def test_bundles_sharing_room_cannot_overlap_under_fcfs(self):
        from shms_ai_optimization.fcfs import schedule_fcfs
        s = scenario('RESOURCE_BUNDLE_2')
        s['resources'][0]['busyIntervals'] = []
        s['resources'][3]['busyIntervals'] = []
        for patient in s['patients']:
            patient['steps'][0]['resourceBundles'] = [
                {'id': 'D1_R1', 'resourceIds': ['D1', 'R1']},
                {'id': 'D2_R1', 'resourceIds': ['D2', 'R1']},
            ]
        result = schedule_fcfs(s)
        self.assertEqual(result['status'], 'FEASIBLE')
        verify_solution(s, result)
        events = sorted(result['schedule'], key=lambda x: x['startMinute'])
        self.assertGreaterEqual(events[1]['startMinute'], events[0]['endMinute'])

    def test_resource_bundle_solution_cannot_change_room(self):
        from shms_ai_optimization.fcfs import schedule_fcfs
        s = scenario('RESOURCE_BUNDLE_2')
        result = schedule_fcfs(s)
        result = copy.deepcopy(result)
        result['schedule'][0]['resourceIds'] = ['D1', 'R2']
        with self.assertRaises(AssertionError):
            verify_solution(s, result)

    def test_missing_timezone_rejected(self):
        s = scenario('BASIC_5')
        s['anchorLocal'] = '2026-10-21T08:00:00'
        with self.assertRaises(ScenarioValidationError):
            validate_scenario(s)

    @unittest.skipUnless(HAS_ORTOOLS, 'Install requirements-optimization.txt to test solver interface')
    def test_short_resource_window_detected_as_infeasible(self):
        r = optimize_journey(scenario('INFEASIBLE_WINDOW'))
        self.assertEqual(r['status'], 'INFEASIBLE')


@unittest.skipUnless(HAS_ORTOOLS, 'Install requirements-optimization.txt to test CP-SAT')
class TestCpSatSolver(unittest.TestCase):
    def test_valid_solutions(self):
        for code in ('BASIC_5', 'CONTENTION_6', 'RESULT_GATE_3'):
            with self.subTest(code=code):
                s = scenario(code)
                r = optimize_journey(s, max_seconds=10)
                self.assertIn(r['status'], ('OPTIMAL', 'FEASIBLE'))
                verify_solution(s, r)
                self.assertFalse(r['productionReady'])
                self.assertEqual(len(r['patientMetrics']), len(s['patients']))

    def test_required_exam_room_not_double_booked(self):
        s = scenario('CONTENTION_6')
        r = optimize_journey(s)
        self.assertIn(r['status'], ('OPTIMAL','FEASIBLE'))
        tasks = sorted((x for x in r['schedule'] if 'ENT_ROOM' in x['requiredResourceIds']),
                       key=lambda x:x['startMinute'])
        self.assertTrue(all(a['endMinute'] <= b['startMinute'] for a,b in zip(tasks,tasks[1:])))

    def test_existing_busy_blocks_immutable_for_cpsat(self):
        s = scenario('BUSY_2')
        result = optimize_journey(s, max_seconds=5)
        self.assertIn(result['status'], ('OPTIMAL', 'FEASIBLE'))
        self.assertEqual(result['schedule'][0]['startMinute'], 30)
        verify_solution(s, result)

    def test_resource_bundle_cpsat(self):
        s = scenario('RESOURCE_BUNDLE_2')
        result = optimize_journey(s, max_seconds=5)
        self.assertIn(result['status'], ('OPTIMAL', 'FEASIBLE'))
        verify_solution(s, result)
        self.assertEqual(len(result['schedule']), 2)

    def test_dependency_respects_result_release(self):
        s = scenario('RESULT_GATE_3')
        r = optimize_journey(s)
        self.assertIn(r['status'], ('OPTIMAL', 'FEASIBLE'))
        evts={(x['patientId'],x['stepId']):x for x in r['schedule']}
        self.assertGreaterEqual(evts[('P01','review')]['startMinute'],
                                evts[('P01','lab')]['endMinute'] + 45)


if __name__ == '__main__':
    unittest.main()
