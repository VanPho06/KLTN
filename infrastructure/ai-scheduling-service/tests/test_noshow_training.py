import unittest
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
import pandas as pd
from shms_ai_training.noshow import SplitConfig,audit_frame,temporal_split,model_metrics

class TestNoShowTemporalProcessing(unittest.TestCase):
    def setUp(self):
        self.frame=pd.DataFrame([
            {'appointment_code':f'A{i}', 'booked_at_utc':bk,
             'scheduled_at_utc':sc,'lead_time_days':1.0,'scheduled_hour_local':8,
             'scheduled_weekday_local':1,'source':'PATIENT_PORTAL',
             'service_code':'DEMO_GENERAL_EXAM','specialty_code':'DEMO_GENERAL',
             'prior_resolved_appointments':0,'prior_no_show_count':0,
             'prior_no_show_rate':0.0,'label_no_show':lab}
            for i,(bk,sc,lab) in enumerate([
             ('2026-07-20T00:00:00Z','2026-07-21T00:00:00Z',0),
             ('2026-07-31T00:00:00Z','2026-08-12T00:00:00Z',1),
             ('2026-08-10T00:00:00Z','2026-08-11T00:00:00Z',1),
             ('2026-09-16T00:00:00Z','2026-09-17T00:00:00Z',0)])
        ])
    def test_leakage_purge_before_validation(self):
        x=temporal_split(self.frame,SplitConfig())
        self.assertEqual(len(x['train']),1)
        self.assertEqual(len(x['validation']),1)
        self.assertEqual(len(x['test']),1)
        self.assertEqual(len(x['excluded']),1)
    def test_bad_ids_detected(self):
        corrupted=self.frame.copy()
        corrupted.loc[1,'appointment_code']='A0'
        self.assertTrue(any('appointment_code' in e for e in audit_frame(corrupted)))
    def test_binary_metrics(self):
        z=model_metrics([0,1,0,1],[0.1,0.9,0.3,0.8])
        self.assertEqual(z['prAucAveragePrecision'],1.0)
    def test_missing_column(self):
        self.assertTrue(audit_frame(self.frame.drop(columns=['source'])))

if __name__=='__main__': unittest.main()
