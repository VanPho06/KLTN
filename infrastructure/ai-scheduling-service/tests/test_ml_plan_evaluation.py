from __future__ import annotations
import copy
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'src'))
from shms_ai_integration.evaluation import (
    realized_scenario, fixed_start_outcome, evaluate_pairs,
)
from shms_ai_optimization.fcfs import schedule_fcfs


def sample():
    return {
        'scenarioId':'B14TEST', 'anchorLocal':'2026-10-21T08:00:00+07:00',
        'horizonMinutes':120,
        'resources':[{'id':'R1','windows':[{'start':0,'end':120}], 'kind':'ROOM'}],
        'patients':[
            {'id':'P01', 'arriveAtMinute':0, 'steps':[
                {'id':'exam','serviceCode':'EXAM','durationMinutes':10,
                 'allowedResourceIds':['R1']}]},
            {'id':'P02', 'arriveAtMinute':0, 'steps':[
                {'id':'exam','serviceCode':'EXAM','durationMinutes':10,
                 'allowedResourceIds':['R1']}]},
        ]}


class TestEvaluation(unittest.TestCase):
    def test_factor_one_preserves_original(self):
        orig=sample()
        result=realized_scenario(orig,1.0)
        self.assertEqual(result,orig)
        self.assertIsNot(result,orig)
    def test_factor_expands_only_duration(self):
        orig=sample()
        actual=realized_scenario(orig,1.25)
        self.assertEqual(actual['patients'][0]['steps'][0]['durationMinutes'],13)
        self.assertEqual(orig['patients'][0]['steps'][0]['durationMinutes'],10)
    def test_bad_multiplier(self):
        for multiplier in (-1,0,2.1,float('nan'),True):
            with self.subTest(multiplier=multiplier),self.assertRaises(ValueError):
                realized_scenario(sample(),multiplier)
    def test_valid_fixed_starts_recomputes(self):
        s=sample(); sched=schedule_fcfs(s)
        outcome=fixed_start_outcome(s,sched)
        self.assertTrue(outcome['validUnderFixedStarts'])
        self.assertEqual(outcome['metrics']['totalJourneyMinutes'],30) # P01 10, P02 20
        self.assertEqual(outcome['metrics']['maxInitialWaitMinutes'],10)
    def test_fixed_starts_overrun_marks_unsafe(self):
        s=sample(); sched=schedule_fcfs(s)
        actual=realized_scenario(s,1.25)
        outcome=fixed_start_outcome(actual,sched)
        self.assertFalse(outcome['validUnderFixedStarts'])
        self.assertGreater(outcome['violations']['resourceOrPatientOverlapPairs'],0)
        self.assertIsNone(outcome['metrics'])
    def test_missing_plan_no_fake_metrics(self):
        outcome=fixed_start_outcome(sample(),{'status':'UNKNOWN'})
        self.assertFalse(outcome['checked'])
        self.assertIsNone(outcome['metrics'])
    def test_evaluate_pairs_same_truth(self):
        s=sample(); result=schedule_fcfs(s)
        plans={key:copy.deepcopy(result) for key in ('fcfs_original','cp_sat_original','fcfs_ml_input','cp_sat_ml_input')}
        plans['cp_sat_original']['status']='OPTIMAL'
        plans['cp_sat_ml_input']['status']='OPTIMAL'
        outcome=evaluate_pairs(s,s,plans,[1.0,1.25],fairness_cap_minutes=12)
        self.assertTrue(outcome['planningComparisonOnSameInputs']['ml_input']['comparable'])
        self.assertTrue(outcome['fixedStartSensitivityOnSameRealizedDurations'][0]['cpSatMlVsOriginalSameRealization']['comparable'])
        self.assertFalse(outcome['fixedStartSensitivityOnSameRealizedDurations'][1]['cpSatMlVsOriginalSameRealization']['comparable'])
    def test_duplicate_realization_multiplier_rejected(self):
        s=sample(); result=schedule_fcfs(s)
        plans={key:copy.deepcopy(result) for key in ('fcfs_original','cp_sat_original','fcfs_ml_input','cp_sat_ml_input')}
        with self.assertRaises(ValueError):
            evaluate_pairs(s,s,plans,[1.0,1.0])


if __name__=='__main__': unittest.main()
