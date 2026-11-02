"""Bài 7: demo-only duration & result release regression experiments."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

PROJECT_ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(PROJECT_ROOT/'src'))
from shms_ai_training.regression import TASKS,load_task,train_task,save_models


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--snapshot',default='demo_002')
    args=parser.parse_args()
    all_results={}
    for task in TASKS:
        df=load_task(PROJECT_ROOT,args.snapshot,task)
        model,report=train_task(df,task)
        all_results[task.name]=(model,report)
    path=save_models(PROJECT_ROOT,args.snapshot,all_results)
    print(json.dumps({
        'snapshot':args.snapshot,
        'artifactDir':str(path),
        'tasks':{
            name:{'selectedModel':report['selectedModel'],
                  'rows':report['split']['rows'],
                  'validationModels':report['validationModels'],
                  'heldOutTest':report['heldOutTest']}
            for name,(_,report) in all_results.items()},
        'syntheticDemoOnly':True,
        'productionReady':False,
    },ensure_ascii=False,indent=2))

if __name__=='__main__':
    main()
