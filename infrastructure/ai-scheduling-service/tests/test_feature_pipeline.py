import sys
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'src'))
sys.path.insert(0,str(ROOT/'scripts'))
from shms_ai_demo.generator import generate
from importlib import util
spec=util.spec_from_file_location('feature_script',ROOT/'scripts'/'06_build_features.py')
mod=util.module_from_spec(spec)
spec.loader.exec_module(mod)

class TestFeaturePipeline(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw=generate()
        cls.docs={f'{svc}/{collection}.jsonl':rows for svc,collections in cls.raw.items() for collection,rows in collections.items()}
        cls.frames=mod.build_features(cls.docs)

    def test_expected_rows(self):
        self.assertEqual(len(self.frames['no_show_features']),208)
        self.assertEqual(len(self.frames['examination_duration_features']),184)
        self.assertEqual(len(self.frames['result_release_features']),88)

    def test_no_show_labels(self):
        df=self.frames['no_show_features']
        self.assertEqual(int(df.label_no_show.sum()),24)
        self.assertTrue(df.label_no_show.isin([0,1]).all())
        self.assertFalse({'patientId','status','checkedInAt'} & set(df.columns))

    def test_all_durations_positive(self):
        self.assertTrue((self.frames['examination_duration_features']['label_examination_duration_min']>0).all())
        self.assertTrue((self.frames['result_release_features']['label_result_release_lag_min']>=0).all())

    def test_prior_only_resolved_past(self):
        df=self.frames['no_show_features']
        self.assertTrue((df.prior_resolved_appointments>=df.prior_no_show_count).all())
        self.assertTrue(df.prior_no_show_rate.between(0,1).all())

if __name__=='__main__':unittest.main()
