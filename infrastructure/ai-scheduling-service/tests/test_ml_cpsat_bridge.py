"""Bài 13 tests. No OR-Tools or MongoDB required for these adapter checks."""
from __future__ import annotations

import tempfile
import unittest
import json
from pathlib import Path
from copy import deepcopy
from types import SimpleNamespace
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))

import joblib
import pandas as pd
from sklearn.dummy import DummyRegressor
from sklearn.pipeline import Pipeline

from shms_ai_training.regression import TASKS, make_preprocessor
from shms_ai_integration.bridge import (
    load_regression_artifacts, fitted_categories, load_explicit_map,
    predict_minutes, build_assisted_scenario, fixed_start_realization_audit,
)


def scenario():
    return {'scenarioId': 'B13_TEST', 'anchorLocal': '2026-10-21T08:00:00+07:00',
            'horizonMinutes': 180, 'resources': [
                {'id': 'DOC', 'windows': [{'start':0,'end':180}]},
                {'id': 'LAB', 'windows': [{'start':0,'end':180}]}],
            'patients': [{'id': 'P01','arriveAtMinute':0,'steps':[
                {'id':'exam','serviceCode':'ENT_EXAM','durationMinutes':20,
                 'allowedResourceIds':['DOC']},
                {'id':'lab','serviceCode':'BLOOD_TEST','durationMinutes':15,
                 'resultLagMinutes':30,'allowedResourceIds':['LAB'], 'dependsOn':['exam']}
            ]}]}


def fitted(task):
    if task.name == 'examination_duration':
        d = pd.DataFrame([{'arrival_hour_local':8,'arrival_weekday_local':2,
                           'priority_class':'NORMAL','service_code':'DEMO_ENT_EXAM'},
                          {'arrival_hour_local':9,'arrival_weekday_local':2,
                           'priority_class':'NORMAL','service_code':'DEMO_ENT_EXAM'}])
        y = [25, 27]
    else:
        d = pd.DataFrame([{'performed_hour_local':8,'performed_weekday_local':2,
                           'service_code':'DEMO_BLOOD_TEST'},
                          {'performed_hour_local':9,'performed_weekday_local':2,
                           'service_code':'DEMO_BLOOD_TEST'}])
        y = [42, 44]
    model = Pipeline([('prep', make_preprocessor(task)), ('model', DummyRegressor(strategy='median'))])
    model.fit(d[task.features], y)
    return {'model': model, 'task': task, 'categories': fitted_categories(model, task)}


class TestMlBridge(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.bundles = {t.name: fitted(t) for t in TASKS}
        cls.maps = {'examination_duration':{'ENT_EXAM':'DEMO_ENT_EXAM'},
                    'result_release':{'BLOOD_TEST':'DEMO_BLOOD_TEST'}}

    def test_categorical_mapping_is_not_silent(self):
        bundle = self.bundles['examination_duration']
        with self.assertRaisesRegex(ValueError, 'Unknown model category'):
            predict_minutes(bundle, {'arrival_hour_local':8, 'arrival_weekday_local':2,
                'priority_class':'UNKNOWN', 'service_code':'DEMO_ENT_EXAM'})

    def test_missing_priority_falls_back(self):
        before = scenario()
        original = deepcopy(before)
        after, meta = build_assisted_scenario(before,self.bundles,self.maps)
        self.assertEqual(before, original)
        self.assertEqual(after['patients'][0]['steps'][0]['durationMinutes'], 20)
        self.assertEqual(meta['counts']['predicted'], 0)

    def test_known_model_is_used_when_context_explicit(self):
        original = scenario()
        after, meta = build_assisted_scenario(original, self.bundles, self.maps,
                        priority_proxy='NORMAL', duration_buffer=5)
        self.assertEqual(after['patients'][0]['steps'][0]['durationMinutes'], 31)
        self.assertEqual(original['patients'][0]['steps'][0]['durationMinutes'], 20)
        self.assertEqual(meta['counts']['predicted'], 1)
        self.assertEqual(after['patients'][0]['steps'][1]['resultLagMinutes'], 30)

    def test_cls_requires_explicit_future_proxy(self):
        orig = scenario()
        fcfs_reference = {'status':'FEASIBLE','schedule':[
            {'patientId':'P01','stepId':'exam','resourceId':'DOC','startMinute':0,
             'endMinute':20,'durationMinutes':20, 'serviceCode':'ENT_EXAM',
             'requiredResourceIds':[], 'resultLagMinutes':0},
            {'patientId':'P01','stepId':'lab','resourceId':'LAB','startMinute':20,
             'endMinute':35,'durationMinutes':15,'serviceCode':'BLOOD_TEST',
             'requiredResourceIds':[], 'resultLagMinutes':30},
            ]}
        assisted, meta = build_assisted_scenario(orig,self.bundles,self.maps,
                           priority_proxy='NORMAL', fcfs_reference=fcfs_reference,
                           enable_future_cls_proxy=True,result_buffer=6)
        self.assertEqual(assisted['patients'][0]['steps'][1]['resultLagMinutes'],49)
        self.assertEqual(meta['counts']['predicted'],2)
        self.assertIn('FCFS_step_end_proxy',next(r['featureContext'] for r in meta['changes']
                           if r['task']=='result_release' and r['source']=='model_proxy'))

    def test_wrong_service_mapping_falls_back(self):
        wrong = deepcopy(self.maps)
        wrong['examination_duration']['ENT_EXAM'] = 'NOT_TRAINED'
        after, meta = build_assisted_scenario(scenario(),self.bundles,wrong,priority_proxy='NORMAL')
        self.assertEqual(after['patients'][0]['steps'][0]['durationMinutes'],20)
        self.assertIn('mapped_service_unknown_to_model', [r['reason'] for r in meta['changes']])

    def test_fixed_start_stress_flags_true_overlap(self):
        sc = {'scenarioId':'B13_OVERLAP','anchorLocal':'2026-10-21T08:00:00+07:00',
              'horizonMinutes':100, 'resources':[{'id':'DOC','windows':[{'start':0,'end':100}]}],
              'patients':[{'id':'P01','arriveAtMinute':0,'steps':[{'id':'exam','serviceCode':'ENT_EXAM',
                            'durationMinutes':20,'allowedResourceIds':['DOC']}]},
                          {'id':'P02','arriveAtMinute':0,'steps':[{'id':'exam','serviceCode':'ENT_EXAM',
                            'durationMinutes':20,'allowedResourceIds':['DOC']}]}]}
        planned = {'status':'FEASIBLE','schedule':[{'patientId':'P01','stepId':'exam','resourceId':'DOC','startMinute':0},
                                                 {'patientId':'P02','stepId':'exam','resourceId':'DOC','startMinute':10}]}
        audit = fixed_start_realization_audit(sc,planned)
        self.assertTrue(audit['anyViolation'])
        self.assertEqual(audit['resourceOrPatientOverlapPairs'],1)

    def test_trusted_artifact_metadata_validation(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            folder = root/'artifacts'/'regression'/'demo_002_experiment_v1'
            for task in TASKS:
                out = folder/task.name
                out.mkdir(parents=True)
                joblib.dump(self.bundles[task.name]['model'],out/'model.joblib')
                (out/'metrics.json').write_text(json.dumps({
                    'task':task.name,'featureColumns':task.features,
                    'predictionAtColumn':task.time_column,
                    'productionReady':False,'syntheticDemoOnly':True,
                    'selectedModel':'dummy_median'}), encoding='utf8')
            bundles = load_regression_artifacts(root,'demo_002')
            self.assertEqual(set(bundles),set(t.name for t in TASKS))
            meta = folder/'result_release'/'metrics.json'
            payload = json.loads(meta.read_text(encoding='utf8'))
            payload['featureColumns'] = ['wrong']
            meta.write_text(json.dumps(payload), encoding='utf8')
            with self.assertRaisesRegex(ValueError,'Invalid training metadata'):
                load_regression_artifacts(root,'demo_002')

    def test_b11_scenario_adapter_and_fcfs_reference(self):
        from shms_ai_optimization.benchmark import make_stress_scenario
        from shms_ai_optimization.fcfs import schedule_fcfs
        from shms_ai_optimization.journey import validate_scenario
        source = make_stress_scenario(patients=6, repetition=1)
        reference = schedule_fcfs(source)
        self.assertEqual(reference['status'], 'FEASIBLE')
        scenario_assisted, meta = build_assisted_scenario(
            source, self.bundles, self.maps, priority_proxy='NORMAL',
            fcfs_reference=reference, duration_buffer=5,
            enable_future_cls_proxy=True, result_buffer=10)
        validate_scenario(scenario_assisted)
        self.assertGreater(meta['counts']['predicted'], 0)
        self.assertEqual(source['patients'][0]['steps'][0]['durationMinutes'],
                         make_stress_scenario(patients=6, repetition=1)['patients'][0]['steps'][0]['durationMinutes'])
        realized = schedule_fcfs(scenario_assisted)
        self.assertEqual(realized['status'], 'FEASIBLE')

    def test_refuses_path_traversal_in_snapshot(self):
        with self.assertRaisesRegex(ValueError,'Invalid snapshot'):
            load_regression_artifacts(Path('.'),'../demo_002')

if __name__=='__main__': unittest.main()
