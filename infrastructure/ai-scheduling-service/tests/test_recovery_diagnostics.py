"""Bài 16 static and mock-based tests; no OR-Tools dependency required."""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
from shms_ai_optimization.recovery import diagnose_residual_failure
from shms_ai_optimization.dynamic import simulate_rolling_replan
from shms_ai_optimization.journey import verify_solution


def scenario():
    return {'scenarioId':'B16_TWO', 'anchorLocal':'2026-10-21T08:00:00+07:00',
            'horizonMinutes':120,
            'resources':[{'id':'ROOM','windows':[{'start':0,'end':120}]}],
            'patients':[{'id':'P01','arriveAtMinute':0,
                         'steps':[{'id':'exam','serviceCode':'EXAM','durationMinutes':20,'allowedResourceIds':['ROOM']}]},
                        {'id':'P02','arriveAtMinute':0,
                         'steps':[{'id':'exam','serviceCode':'EXAM','durationMinutes':20,'allowedResourceIds':['ROOM']}]}]}


def original_plan():
    obj = scenario()
    sch = []
    for i,p in enumerate(obj['patients']):
        sch.append({'patientId':p['id'], 'stepId':'exam', 'serviceCode':'EXAM',
                    'resourceId':'ROOM', 'startMinute':20*i, 'endMinute':20*(i+1),
                    'durationMinutes':20, 'requiredResourceIds':[], 'resultLagMinutes':0})
    result = {'scenarioId':obj['scenarioId'], 'status':'FEASIBLE', 'schedule':sch}
    verify_solution(obj,result)
    return result


class RecoveryDiagnosticsTests(unittest.TestCase):
    def test_uncapped_feasible_identifies_witness_wait_above_cap(self):
        calls=[]
        def fake_solver(*args,**kwargs):
            calls.append(kwargs)
            return {'status':'FEASIBLE', 'patientMetrics':[
                {'patientId':'P01','initialWaitMinutes':0},
                {'patientId':'P02','initialWaitMinutes':30},
            ]}
        frozen={('P01','exam'):{'startMinute':0,'knownEndMinute':30,'resourceId':'ROOM'}}
        info=diagnose_residual_failure(scenario(),original_plan(),frozen,20,
                    fairness_cap_minutes=20,solver_fn=fake_solver,probe_max_seconds=2)
        self.assertEqual(calls[0]['max_initial_wait_minutes'],None)
        self.assertEqual(info['occupiedResourcesNow']['ROOM'][0]['knownEndMinute'],30)
        self.assertEqual(info['pendingSteps'][0]['firstServiceDeadlineMinuteIfUnstarted'],20)
        self.assertEqual(info['uncappedProbe']['witnessPatientsOverFairnessCap'],[
            {'patientId':'P02','initialWaitMinutes':30}])
        self.assertTrue(info['neverAutomaticallyApplyUncappedSchedule'])

    def test_uncapped_infeasible_indicates_other_issue(self):
        info=diagnose_residual_failure(scenario(),original_plan(),{},20,
                    fairness_cap_minutes=20,solver_fn=lambda *a,**k:{'status':'INFEASIBLE'})
        self.assertEqual(info['uncappedProbe']['status'],'INFEASIBLE')
        self.assertIn('even WITHOUT fairness',info['interpretation'])

    def test_uncapped_unknown_is_not_proof(self):
        info=diagnose_residual_failure(scenario(),original_plan(),{},20,
                    fairness_cap_minutes=20,solver_fn=lambda *a,**k:{'status':'UNKNOWN'})
        self.assertIn('NOT established',info['interpretation'])

    def test_fails_on_invalid_snapshot(self):
        for invalid in (True,-1,200):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                diagnose_residual_failure(scenario(),original_plan(),{},invalid,
                     fairness_cap_minutes=20,solver_fn=lambda *a,**k:{'status':'UNKNOWN'})

    def test_dynamic_failure_diagnostics_are_opt_in_and_do_not_relax_plan(self):
        calls=[]
        def fake_replan(*args,**kwargs):
            calls.append(kwargs)
            if kwargs.get('max_initial_wait_minutes') is None:
                return {'status':'FEASIBLE', 'patientMetrics':[
                    {'patientId':'P01','initialWaitMinutes':0},
                    {'patientId':'P02','initialWaitMinutes':30},
                ]}
            return {'status':'INFEASIBLE','reason':'No residual schedule'}
        with patch('shms_ai_optimization.dynamic.replan_pending',side_effect=fake_replan):
            result=simulate_rolling_replan(scenario(),scenario(),original_plan(),
                       factor=1.5, max_initial_wait_minutes=20,
                       diagnose_on_failure=True, max_seconds=2)
        self.assertEqual(result['status'],'REPLAN_INFEASIBLE')
        self.assertEqual(result['replanCount'],1)
        self.assertEqual(len(calls),2)
        self.assertEqual(result['replanEvents'][0]['failureDiagnosis']['uncappedProbe']['status'],'FEASIBLE')
        self.assertNotIn('schedule',result)

    def test_no_diagnostic_probe_by_default(self):
        calls=[]
        def fake_replan(*args,**kwargs):
            calls.append(kwargs)
            return {'status':'INFEASIBLE','reason':'No residual schedule'}
        with patch('shms_ai_optimization.dynamic.replan_pending',side_effect=fake_replan):
            result=simulate_rolling_replan(scenario(),scenario(),original_plan(),
                       factor=1.5,max_initial_wait_minutes=20,max_seconds=2)
        self.assertEqual(len(calls),1)
        self.assertNotIn('failureDiagnosis',result['replanEvents'][0])


if __name__=='__main__':
    unittest.main()
