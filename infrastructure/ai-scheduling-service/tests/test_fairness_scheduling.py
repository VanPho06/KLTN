"""Tests for new fairness cap and benchmark. Solver tests skip without OR-Tools."""
from __future__ import annotations

import copy
import unittest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))

from shms_ai_optimization.benchmark import make_stress_scenario, scenario_hash
from shms_ai_optimization.fairness import _reduce_percent, aggregate_fairness, compare_fairness
from shms_ai_optimization.journey import optimize_journey, validate_scenario, verify_solution

try:
    from ortools.sat.python import cp_model  # noqa:F401
    SOLVER_AVAILABLE = True
except ImportError:
    SOLVER_AVAILABLE = False


def small_case():
    return {
        'scenarioId': 'B12_SMALL', 'anchorLocal': '2026-10-21T08:00:00+07:00',
        'horizonMinutes': 60,
        'resources': [{'id': 'MACHINE', 'kind': 'MACHINE',
                       'windows': [{'start': 0, 'end': 60}]}],
        'patients': [
            {'id': 'P01', 'arriveAtMinute': 0, 'steps': [
                {'id': 's', 'serviceCode': 'S', 'durationMinutes': 10,
                 'allowedResourceIds': ['MACHINE']}]},
            {'id': 'P02', 'arriveAtMinute': 0, 'steps': [
                {'id': 's', 'serviceCode': 'S', 'durationMinutes': 10,
                 'allowedResourceIds': ['MACHINE']}]},
        ],
    }


class TestFairnessNonSolver(unittest.TestCase):
    def test_caps_accept_none_without_solver(self):
        with self.assertRaises(ValueError):
            optimize_journey(small_case(), max_initial_wait_minutes=-1)
        with self.assertRaises(ValueError):
            optimize_journey(small_case(), max_initial_wait_minutes=True)
        with self.assertRaises(ValueError):
            optimize_journey(small_case(), max_initial_wait_minutes=1.5)

    def test_scenario_stable(self):
        self.assertEqual(scenario_hash(make_stress_scenario(patients=6, repetition=1)),
                         scenario_hash(make_stress_scenario(patients=6, repetition=1)))

    def test_reduction_arithmetic(self):
        self.assertEqual(_reduce_percent(500, 455), 9.0)
        self.assertIsNone(_reduce_percent(0, 0))

    def test_reject_duplicate_slacks(self):
        with self.assertRaises(ValueError):
            compare_fairness(small_case(), slacks=(0, 0))

    def test_aggregate_absent_solution_stays_none(self):
        example = {'patients': 6, 'variants': {
            'fcfs': {'status': 'FEASIBLE', 'comparable': True,
                     'maxInitialWaitMinutes': 10, 'runtimeSeconds': 0.01},
            'original': {'status': 'UNKNOWN', 'comparable': False, 'runtimeSeconds': 1.0},
            'fair_0': {'status': 'UNKNOWN', 'comparable': False, 'runtimeSeconds': 1.0},
        }}
        summary = aggregate_fairness([example])
        self.assertEqual(summary['byLoad']['6']['methods']['fair_0']['completeFeasible'], 0)
        self.assertIsNone(summary['byLoad']['6']['methods']['fair_0']['meanJourneyReductionPercentVsFcfsPaired'])
        self.assertEqual(summary['byLoad']['6']['methods']['original']['statusCounts']['UNKNOWN'], 1)

    def test_cannot_aggregate_empty(self):
        with self.assertRaises(ValueError):
            aggregate_fairness([])


@unittest.skipUnless(SOLVER_AVAILABLE, 'OR-Tools not installed in this environment')
class TestFairnessSolver(unittest.TestCase):
    def test_original_backward_compatible(self):
        data = small_case()
        report = optimize_journey(data, max_seconds=5)
        self.assertEqual(report['status'], 'OPTIMAL')
        self.assertNotIn('fairnessConstraint', report)
        self.assertEqual(report['objectiveValue'], 3010)
        verify_solution(data, report)

    def test_hard_zero_cap_infeasible(self):
        report = optimize_journey(small_case(), max_seconds=5, max_initial_wait_minutes=0)
        self.assertEqual(report['status'], 'INFEASIBLE')

    def test_wait_cap_ten_feasible(self):
        report = optimize_journey(small_case(), max_seconds=5, max_initial_wait_minutes=10)
        self.assertIn(report['status'], ('OPTIMAL', 'FEASIBLE'))
        self.assertEqual(report['fairnessConstraint']['maxInitialWaitMinutes'], 10)
        self.assertLessEqual(max(r['initialWaitMinutes'] for r in report['patientMetrics']), 10)

    def test_variants_have_hard_max_wait_bounds(self):
        scenario = small_case()
        before = copy.deepcopy(scenario)
        report = compare_fairness(scenario, max_seconds=5, slacks=(0, 15))
        self.assertEqual(scenario, before)
        self.assertEqual(set(report['variants']), {'fcfs', 'original', 'fair_0', 'fair_15'})
        ref = report['variants']['fcfs']['maxInitialWaitMinutes']
        for name, slack in [('fair_0', 0), ('fair_15', 15)]:
            entry = report['variants'][name]
            self.assertEqual(entry['capMaxInitialWaitMinutes'], ref + slack)
            self.assertTrue(entry['comparable'])
            self.assertLessEqual(entry['maxInitialWaitMinutes'], ref + slack)


if __name__ == '__main__':
    unittest.main()
