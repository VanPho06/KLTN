"""Bài 17 HTTP contract checks. No OR-Tools required (solver is mocked)."""
from __future__ import annotations

import json
import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

import shms_ai_api.app as api


SCENARIO = {
    'scenarioId': 'B17_TEST_1',
    'anchorLocal': '2026-10-21T08:00:00+07:00',
    'horizonMinutes': 120,
    'resources': [{'id': 'R1', 'kind': 'ROOM', 'windows': [{'start': 0, 'end': 120}]}],
    'patients': [{'id': 'P01', 'arriveAtMinute': 0,
                  'steps': [{'id': 'exam', 'serviceCode': 'EXAM', 'durationMinutes': 15,
                             'allowedResourceIds': ['R1']}]}],
}


def diagnosed_report():
    return {'scenarioId': 'B17_TEST_1', 'syntheticDemoOnly': True, 'productionReady': False,
            'realizations': [{'durationMultiplier': 1.3, 'methods': {
                'original': {'rolling': {'status': 'REPLAN_INFEASIBLE', 'reason': 'No residual schedule',
                                        'replanEvents': [{'atMinute': 61, 'status': 'INFEASIBLE',
                                                          'failureDiagnosis': {
                    'atMinute': 61, 'fairnessCapMinutes': 40,
                    'pendingSteps': [{'patientId': 'P02', 'stepId': 'lab',
                                      'patientAlreadyStarted': False, 'dependsOn': [],
                                      'allowedResourceIds': ['LAB_ROOM'], 'requiredResourceIds': [],
                                      'firstServiceDeadlineMinuteIfUnstarted': 65}],
                    'occupiedResourcesNow': {'LAB_ROOM': [{'knownEndMinute': 67}]},
                    'uncappedProbe': {'status': 'OPTIMAL', 'witnessMaxInitialWaitMinutes': 42},
                }}]}}}}]}


class ResearchApiTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(api.app)
        self.good = {'scenario': SCENARIO, 'acknowledgeSyntheticOnly': True}
        self.setting = patch.dict(os.environ, {'SHMS_AI_RESEARCH_API_ENABLED': '1'})
        self.setting.start()
        self.addCleanup(self.setting.stop)

    def test_health_live_and_disabled_research(self):
        self.assertEqual(self.client.get('/health/live').status_code, 200)
        with patch.dict(os.environ, {'SHMS_AI_RESEARCH_API_ENABLED': '0'}):
            self.assertEqual(self.client.get('/health/ready').status_code, 503)
            self.assertEqual(self.client.post('/v1/research/scenarios/validate', json=self.good).status_code, 403)

    def test_validation_success(self):
        response = self.client.post('/v1/research/scenarios/validate', json=self.good)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['numSteps'], 1)
        self.assertFalse(response.json()['writesS2'])

    def test_fcfs_end_to_end(self):
        response = self.client.post('/v1/research/schedules/solve', json={**self.good, 'method': 'FCFS'})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()['result']['status'], 'FEASIBLE')
        self.assertEqual(response.json()['result']['schedule'][0]['startMinute'], 0)

    def test_missing_explicit_acknowledgment_is_rejected(self):
        request = {'scenario': SCENARIO}
        self.assertEqual(self.client.post('/v1/research/scenarios/validate', json=request).status_code, 422)
        self.assertEqual(self.client.post('/v1/research/scenarios/validate',
                                          json={**request, 'acknowledgeSyntheticOnly': False}).status_code, 422)

    def test_reject_unexpected_patient_data_fields(self):
        request = json.loads(json.dumps(self.good))
        request['scenario']['patients'][0]['email'] = 'someone@example.com'
        self.assertEqual(self.client.post('/v1/research/scenarios/validate', json=request).status_code, 422)

    def test_fcfs_cap_rejected_instead_of_ignored(self):
        response = self.client.post('/v1/research/schedules/solve',
                                    json={**self.good, 'method': 'FCFS', 'maxInitialWaitMinutes': 40})
        self.assertEqual(response.status_code, 422)

    def test_cp_sat_forwards_hard_cap(self):
        with patch.object(api, 'optimize_journey', return_value={'status': 'OPTIMAL', 'scenarioId': 'B17_TEST_1'}) as fn:
            r = self.client.post('/v1/research/schedules/solve',
                                 json={**self.good, 'method': 'CP_SAT',
                                       'maxSeconds': 2.5, 'maxInitialWaitMinutes': 40})
        self.assertEqual(r.status_code, 200, r.text)
        self.assertEqual(r.json()['result']['status'], 'OPTIMAL')
        fn.assert_called_once_with(SCENARIO, max_seconds=2.5, max_initial_wait_minutes=40)

    def test_cp_sat_unavailable_503(self):
        with patch.object(api, 'optimize_journey', side_effect=RuntimeError('missing ortools')):
            r = self.client.post('/v1/research/schedules/solve', json={**self.good, 'method': 'CP_SAT'})
        self.assertEqual(r.status_code, 503)
        self.assertNotIn('missing ortools', r.text)

    def test_solver_unknown_returned_not_labeled_infeasible(self):
        with patch.object(api, 'optimize_journey', return_value={'status': 'UNKNOWN', 'reason': 'time limit'}):
            r = self.client.post('/v1/research/schedules/solve', json={**self.good, 'method': 'CP_SAT'})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()['result']['status'], 'UNKNOWN')

    def test_recovery_read_only_advisory(self):
        r = self.client.post('/v1/research/recovery/advice',
                             json={'diagnosedReport': diagnosed_report(), 'acknowledgeSyntheticOnly': True})
        self.assertEqual(r.status_code, 200, r.text)
        out = r.json()['result']
        self.assertEqual(out['numDiagnosedFailures'], 1)
        self.assertEqual(out['cases'][0]['evidence']['exactMinimumAdditionalAllowanceForFrozenSnapshotMinutes'], 2)
        self.assertFalse(out['automaticallyWriteS2'])
        self.assertTrue(all(not o['automaticActionPermitted'] for o in out['cases'][0]['advisoryOptions']))

    def test_reject_unrelated_advisory_json_as_diagnostic_input(self):
        r = self.client.post('/v1/research/recovery/advice', json={
            'diagnosedReport': {'scenarioId': 'B17_TEST_1', 'syntheticDemoOnly': True,
                                'productionReady': False, 'cases': []},
            'acknowledgeSyntheticOnly': True})
        self.assertEqual(r.status_code, 422)

    def test_reject_bad_json_and_wrong_media_type(self):
        self.assertEqual(self.client.post('/v1/research/scenarios/validate',
                                          data='{broken', headers={'Content-Type': 'application/json'}).status_code, 400)
        self.assertEqual(self.client.post('/v1/research/scenarios/validate',
                                          data='{}', headers={'Content-Type': 'text/plain'}).status_code, 415)
        self.assertEqual(self.client.post('/v1/research/scenarios/validate',
                                          data='{"scenario":{},"scenario":{}}',
                                          headers={'Content-Type': 'application/json'}).status_code, 400)

    def test_reject_excessive_body(self):
        r = self.client.post('/v1/research/scenarios/validate',
                             data=b'x'*(api.MAX_JSON_BYTES + 1),
                             headers={'Content-Type': 'application/json'})
        self.assertEqual(r.status_code, 413)

    def test_reject_invalid_solver_options(self):
        for value in (True, -1, 100, '5'):
            r = self.client.post('/v1/research/schedules/solve',
                                 json={**self.good, 'method': 'CP_SAT', 'maxSeconds': value})
            self.assertEqual(r.status_code, 422, str(value))
        for value in (-1, True, 1500):
            r = self.client.post('/v1/research/schedules/solve',
                                 json={**self.good, 'method': 'CP_SAT', 'maxInitialWaitMinutes': value})
            self.assertEqual(r.status_code, 422, str(value))

    def test_health_ready_degrades_without_ortools(self):
        with patch.object(api.importlib.util, 'find_spec', return_value=None):
            r = self.client.get('/health/ready')
        self.assertEqual(r.status_code, 503)
        self.assertEqual(r.json()['reason'], 'ortools_not_installed')


if __name__ == '__main__':
    unittest.main()
