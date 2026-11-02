import sys
import unittest
from pathlib import Path
import importlib.util

script=Path(__file__).resolve().parents[1]/'scripts'/'13_analyze_thresholds.py'
spec=importlib.util.spec_from_file_location('shms_bai6_thresholds',script)
module=importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class TestThresholdAnalysis(unittest.TestCase):
    def test_confusion(self):
        result=module.confusion_at_threshold([0,1,0,1],[0.1,0.8,0.7,0.9],0.5)
        self.assertEqual((result['tp'],result['fp'],result['tn'],result['fn']),(2,1,1,0))
        self.assertEqual(result['recall'],1.0)
    def test_f2_perfect(self):
        best, rows=module.select_validation_threshold([0,1,0,1],[0.1,0.9,0.2,0.8])
        self.assertAlmostEqual(best['f2'],1.0)
        self.assertEqual(len(rows),99)
    def test_top10(self):
        y=[1]+[0]*9
        p=[0.99]+[0.1]*9
        result=module.top_fraction_metrics(y,p)
        self.assertEqual(result['appointmentsReviewed'],1)
        self.assertEqual(result['trueNoShowInReviewed'],1)
        self.assertEqual(result['liftOverBaseRate'],10.0)
    def test_bins(self):
        bins=module.calibration_bins([0,1,0,1],[0.01,0.55,0.1,1.0])
        self.assertEqual(sum(x['count'] for x in bins),4)
    def test_bad_threshold(self):
        with self.assertRaises(ValueError):
            module.confusion_at_threshold([0,1],[0.1,0.9],0)

if __name__=='__main__':
    unittest.main()
