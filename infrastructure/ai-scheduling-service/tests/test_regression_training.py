"""Run with: .\\.venv\\Scripts\\python.exe -m unittest discover -s tests -v"""
import sys
import unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
import pandas as pd
from shms_ai_training.regression import TASKS,audit_task,chronological_split,train_task,regression_metrics


def sample(task,n=500):
    # Sufficient time span and cardinality for a chronological experiment.
    stamps=pd.date_range('2026-06-01', periods=n, freq='4h',tz='UTC')
    d={task.id_column:[f'ID{i}' for i in range(n)],
       task.time_column:[x.isoformat() for x in stamps],
       task.label:[float(20+(i%5)*2) for i in range(n)]}
    for col in task.numerical:
        d[col]=[i%7 for i in range(n)]
    for col in task.categorical:
        d[col]=['NORMAL' if i%2 else 'OTHER' for i in range(n)]
    return pd.DataFrame(d)

class TestRegressionPipeline(unittest.TestCase):
    def test_schema_valid(self):
        for task in TASKS:
            self.assertEqual(audit_task(sample(task),task),[])

    def test_bad_target_rejected(self):
        task=TASKS[0]; df=sample(task); df.loc[0,task.label]=-1
        self.assertTrue(audit_task(df,task))

    def test_future_maturity_crossing_split_excluded(self):
        for task in TASKS:
            frame=sample(task)
            groups,info=chronological_split(frame,task)
            val=pd.Timestamp(info['validationStartUtc'])
            tst=pd.Timestamp(info['testStartUtc'])
            tr_t=pd.to_datetime(groups['train'][task.time_column],utc=True)
            vl_t=pd.to_datetime(groups['validation'][task.time_column],utc=True)
            te_t=pd.to_datetime(groups['test'][task.time_column],utc=True)
            mature=pd.Timedelta(hours=task.maturity_hours)
            self.assertTrue(((tr_t+mature)<=val).all())
            self.assertTrue(((vl_t+mature)<=tst).all())
            self.assertTrue((te_t>=tst).all())
            self.assertEqual(sum(len(v) for v in groups.values()),len(frame))

    def test_metrics_perfect_prediction(self):
        m=regression_metrics([10,20,30],[10,20,30]);self.assertEqual(m['maeMinutesLowerBetter'],0)
        self.assertEqual(m['rmseMinutesLowerBetter'],0)

    def test_demo_training_selects_valid_candidate(self):
        task=TASKS[0]
        _,report=train_task(sample(task),task)
        self.assertIn(report['selectedModel'],('dummy_median','ridge','random_forest'))
        self.assertFalse(report['productionReady'])

if __name__=='__main__': unittest.main()
