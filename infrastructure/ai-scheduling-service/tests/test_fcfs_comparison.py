from __future__ import annotations

import copy
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'src'))
from shms_ai_optimization.fcfs import schedule_fcfs, compare_reports
from shms_ai_optimization.journey import verify_solution


def scenario(name):
    return json.loads((ROOT/'scenarios'/'journey'/f'{name}.json').read_text(encoding='utf8'))


class TestFcfsComparison(unittest.TestCase):
    def test_fcfs_valid_three_scenarios(self):
        for name in ('BASIC_5', 'CONTENTION_6', 'RESULT_GATE_3'):
            with self.subTest(name=name):
                s = scenario(name)
                result = schedule_fcfs(s)
                self.assertEqual(result['status'], 'FEASIBLE')
                verify_solution(s, result)

    def test_repeatable(self):
        s = scenario('CONTENTION_6')
        self.assertEqual(schedule_fcfs(s), schedule_fcfs(s))

    def test_no_overlapping_required_room(self):
        r = schedule_fcfs(scenario('CONTENTION_6'))
        rooms = sorted((e for e in r['schedule'] if 'ENT_ROOM' in e['requiredResourceIds']), key=lambda e: e['startMinute'])
        self.assertTrue(all(a['endMinute']<=b['startMinute'] for a,b in zip(rooms,rooms[1:])))

    def test_result_gate(self):
        r = schedule_fcfs(scenario('RESULT_GATE_3'))
        events={(e['patientId'],e['stepId']):e for e in r['schedule']}
        self.assertGreaterEqual(events[('P01','review')]['startMinute'], events[('P01','lab')]['endMinute']+45)

    def test_unscheduled_does_not_claim_infeasible(self):
        r = schedule_fcfs(scenario('INFEASIBLE_WINDOW'))
        self.assertEqual(r['status'], 'UNSCHEDULED')
        self.assertFalse(r['productionReady'])

    def test_compare_rejects_scenario_mismatch(self):
        a = scenario('BASIC_5'); b = scenario('CONTENTION_6')
        with self.assertRaises(ValueError):
            compare_reports(a, {'scenarioId':'OTHER'}, schedule_fcfs(a))

    def test_compare_rejects_invalid_objective(self):
        # No OR-Tools needed: use same feasible schedule as both to validate the comparison machinery.
        s = scenario('BASIC_5')
        fcfs = schedule_fcfs(s)
        fake_cp = copy.deepcopy(fcfs)
        fake_cp['status'] = 'OPTIMAL'
        fake_cp['objectiveValue'] += 1
        with self.assertRaises(ValueError):
            compare_reports(s, fake_cp, fcfs)

    def test_compare_same_solution_zero_gain(self):
        s = scenario('BASIC_5')
        fcfs = schedule_fcfs(s)
        cp = copy.deepcopy(fcfs)
        cp['status'] = 'FEASIBLE'
        r = compare_reports(s, cp, fcfs)
        self.assertEqual(r['improvementsFcfsMinusCpSat']['totalJourneyMinutes'], 0)
        self.assertEqual(r['totalJourneyReductionPercent'], 0)

if __name__ == '__main__':
    unittest.main()
