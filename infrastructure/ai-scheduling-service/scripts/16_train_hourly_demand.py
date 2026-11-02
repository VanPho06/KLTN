"""Train demo-only next-day hourly demand model; do not reuse test for tuning."""
import argparse
import json
import sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'src'))
from shms_ai_training.demand import load_features, train, save_training

parser=argparse.ArgumentParser()
parser.add_argument('--snapshot',required=True)
args=parser.parse_args()
frame=load_features(ROOT,args.snapshot)
model,report=train(frame)
dest=save_training(ROOT,args.snapshot,model,report)
print(json.dumps({'artifactDir':str(dest),'selectedModel':report['selectedModel'],
                  'split':report['split'],'validationModels':report['validationModels'],
                  'heldOutTest':report['heldOutTest'],'syntheticDemoOnly':True,
                  'productionReady':False},ensure_ascii=False,indent=2))
