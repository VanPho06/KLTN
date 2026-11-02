import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
from shms_ai_optimization.benchmark import aggregate, fairness, make_stress_scenario, percentile, scenario_hash
from shms_ai_optimization.fcfs import schedule_fcfs
from shms_ai_optimization.journey import validate_scenario, verify_solution


class TestMultiLoadBenchmark(unittest.TestCase):
    def test_deterministic_reproducibility(self):
        a = make_stress_scenario(patients=12, repetition=2, seed=2026)
        b = make_stress_scenario(patients=12, repetition=2, seed=2026)
        self.assertEqual(scenario_hash(a), scenario_hash(b))

    def test_seed_changes_workload(self):
        a = make_stress_scenario(patients=12, repetition=2, seed=2026)
        b = make_stress_scenario(patients=12, repetition=2, seed=2027)
        self.assertNotEqual(scenario_hash(a), scenario_hash(b))

    def test_all_three_pathways_valid(self):
        s = make_stress_scenario(patients=18, repetition=1)
        self.assertEqual(validate_scenario(s)['totalSteps'], 36)
        self.assertEqual(len(s['resources']), 5)
        for p in s['patients']:
            self.assertEqual(len(p['steps']), 2)
            self.assertTrue(any(step.get('dependsOn') for step in p['steps']))

    def test_generated_fcfs_schedule_is_verified(self):
        for load in (6, 12, 18):
            s = make_stress_scenario(patients=load, repetition=1)
            r = schedule_fcfs(s)
            self.assertEqual(r['status'], 'FEASIBLE')
            verify_solution(s, r)
            self.assertEqual(r['numSteps'], 2*load)

    def test_invalid_inputs_rejected(self):
        with self.assertRaises(ValueError):
            make_stress_scenario(patients=41, repetition=1)
        with self.assertRaises(ValueError):
            make_stress_scenario(patients=6, repetition=0)
        with self.assertRaises(ValueError):
            make_stress_scenario(patients=True, repetition=1)

    def test_p90_nearest_rank(self):
        self.assertEqual(percentile(list(range(1, 11)), .9), 9)
        with self.assertRaises(ValueError):
            percentile([], .9)

    def test_fairness(self):
        r = {'patientMetrics': [
            {'initialWaitMinutes': 2, 'journeyMinutes': 20},
            {'initialWaitMinutes': 12, 'journeyMinutes': 50},
            {'initialWaitMinutes': 5, 'journeyMinutes': 30}]}
        out = fairness(r)
        self.assertEqual(out['maxInitialWaitMinutes'], 12)
        self.assertEqual(out['p90JourneyMinutes'], 50)

    def test_aggregate_excludes_unpaired(self):
        rows = [
            {'patients': 6, 'comparable': True, 'cpSatStatus': 'OPTIMAL', 'fcfsStatus': 'FEASIBLE',
             'cpSatRuntimeSeconds': 1, 'fcfsRuntimeSeconds': .01, 'totalJourneyReductionPercent': 9,
             'fcfsMaxInitialWaitMinutes': 20, 'cpSatMaxInitialWaitMinutes': 25},
            {'patients': 6, 'comparable': False, 'cpSatStatus': 'UNKNOWN', 'fcfsStatus': 'FEASIBLE',
             'cpSatRuntimeSeconds': 3, 'fcfsRuntimeSeconds': .01}]
        out = aggregate(rows)
        self.assertEqual(out['pairedComparableInstances'], 1)
        self.assertEqual(out['byLoad']['6']['meanJourneyReductionPercentPaired'], 9)
        self.assertEqual(out['byLoad']['6']['meanMaxInitialWaitDifferenceFcfsMinusCpSat'], -5)
        self.assertEqual(out['byLoad']['6']['cpSatStatusCounts']['UNKNOWN'], 1)

    def test_all_unpaired_has_no_improvement_claim(self):
        rows = [{'patients': 18, 'comparable': False, 'cpSatStatus': 'UNKNOWN',
                 'fcfsStatus': 'UNSCHEDULED', 'cpSatRuntimeSeconds': 1.0, 'fcfsRuntimeSeconds': 0.1}]
        result = aggregate(rows)['byLoad']['18']
        self.assertIsNone(result['meanJourneyReductionPercentPaired'])
        self.assertEqual(result['pairedComparableInstances'], 0)


if __name__ == '__main__':
    unittest.main()
