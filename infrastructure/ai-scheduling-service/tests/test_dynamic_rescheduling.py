"""Bài 15 tests. Solver-specific tests run when OR-Tools is installed."""
import importlib.util
import sys
import unittest
from copy import deepcopy
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
from shms_ai_optimization.dynamic import scaled_truth, simulate_rolling_replan, replan_pending
from shms_ai_optimization.journey import optimize_journey, verify_solution

HAVE_ORTOOLS = importlib.util.find_spec('ortools') is not None


def scenario():
    return {
        'scenarioId':'B15_TEST', 'anchorLocal':'2026-10-21T08:00:00+07:00',
        'horizonMinutes': 120,
        'resources':[{'id':'ROOM_A','kind':'ROOM','windows':[{'start':0,'end':120}]}],
        'patients':[
          {'id':'P01','arriveAtMinute':0, 'steps':[{'id':'exam','serviceCode':'EXAM','durationMinutes':20,'allowedResourceIds':['ROOM_A']}]},
          {'id':'P02','arriveAtMinute':0, 'steps':[{'id':'exam','serviceCode':'EXAM','durationMinutes':20,'allowedResourceIds':['ROOM_A']}]},
        ]}


class TestStaticDynamic(unittest.TestCase):
    def test_scale_duration_only(self):
        obj = scenario()
        before = deepcopy(obj)
        new = scaled_truth(obj, 1.15)
        self.assertEqual(new['patients'][0]['steps'][0]['durationMinutes'], 23)
        self.assertEqual(obj, before)

    def test_scale_rejects_bool_nan_negative(self):
        for val in [True, 0.9, 2.1, float('nan'), float('inf')]:
            with self.subTest(val=val), self.assertRaises(ValueError):
                scaled_truth(scenario(), val)

    def test_initial_plan_must_be_feasible(self):
        with self.assertRaises(ValueError):
            simulate_rolling_replan(scenario(), scenario(), {'status': 'INFEASIBLE'}, factor=1.0)

    def test_invalid_replan_limit(self):
        with self.assertRaises(ValueError):
            simulate_rolling_replan(scenario(), scenario(), {'status': 'OPTIMAL'}, factor=1.0, max_replans=-1)


@unittest.skipUnless(HAVE_ORTOOLS, 'OR-Tools not installed in this environment')
class TestCpSatDynamic(unittest.TestCase):
    def test_no_changes_at_factor_one(self):
        obj = scenario()
        plan = optimize_journey(obj, max_seconds=2)
        self.assertIn(plan['status'], ['OPTIMAL','FEASIBLE'])
        result = simulate_rolling_replan(obj, obj, plan, factor=1.0, max_seconds=2)
        self.assertEqual(result['status'], 'COMPLETE')
        self.assertEqual(result['replanCount'], 0)
        self.assertEqual(result['metrics']['totalJourneyMinutes'], 60)

    def test_overrun_freezes_started_and_repairs_pending(self):
        obj = scenario()
        plan = optimize_journey(obj, max_seconds=2)
        result = simulate_rolling_replan(obj, obj, plan, factor=1.5, max_seconds=2)
        self.assertEqual(result['status'], 'COMPLETE', result.get('reason'))
        self.assertGreaterEqual(result['replanCount'], 1)
        self.assertEqual(result['metrics']['totalJourneyMinutes'], 90)
        events = sorted(result['schedule'], key=lambda x:x['startMinute'])
        self.assertEqual(events[0]['startMinute'], 0)
        self.assertEqual(events[1]['startMinute'], 30)
        verify_solution(scaled_truth(obj, 1.5), {
            'scenarioId':obj['scenarioId'], 'status':'FEASIBLE', 'schedule':result['schedule']})

    def test_replan_limit_is_explicit(self):
        obj = scenario()
        plan = optimize_journey(obj, max_seconds=2)
        result = simulate_rolling_replan(obj, obj, plan, factor=1.5,
                                         max_replans=0, max_seconds=2)
        self.assertEqual(result['status'], 'REPLAN_LIMIT')
        self.assertNotIn('metrics', result)

    def test_fairness_too_strict_returns_no_feasible_schedule(self):
        obj = scenario()
        plan = optimize_journey(obj, max_seconds=2)
        result = simulate_rolling_replan(obj, obj, plan, factor=1.5,
                                         max_initial_wait_minutes=20, max_seconds=2)
        # With one resource, second patient cannot start before minute 30.
        self.assertEqual(result['status'], 'REPLAN_INFEASIBLE')

    def test_replanner_cannot_reallocate_started_step(self):
        obj = scenario()
        plan = optimize_journey(obj, max_seconds=2)
        first = min(plan['schedule'], key=lambda e:e['startMinute'])
        key = (first['patientId'], first['stepId'])
        fixed = {key: {'startMinute':0,'knownEndMinute':30,'resourceId':'ROOM_A'}}
        repaired = replan_pending(obj,plan,fixed,20,max_seconds=2)
        self.assertIn(repaired['status'], ('FEASIBLE', 'OPTIMAL'))
        same = next(e for e in repaired['schedule'] if (e['patientId'], e['stepId']) == key)
        self.assertEqual((same['startMinute'], same['endMinute'], same['resourceId']), (0,30,'ROOM_A'))


if __name__ == '__main__':
    unittest.main()
