"""Build immutable derived hourly demand dataset from demo_002 raw EJSONL."""
import argparse
import json
import sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'src'))
from shms_ai_training.demand import load_source,build_hourly_demand,save_features,LABEL

parser=argparse.ArgumentParser()
parser.add_argument('--snapshot',required=True)
args=parser.parse_args()
manifest,docs,digest=load_source(ROOT,args.snapshot)
frame=build_hourly_demand(manifest,docs)
path=save_features(ROOT,args.snapshot,frame,digest)
print(json.dumps({'output':str(path),'rows':len(frame),
                  'historicalDays':int(frame.service_date_local.nunique()),
                  'specialties':sorted(frame.specialty_code.unique().tolist()),
                  'totalArrivals':int(frame[LABEL].sum()),
                  'meanHourlyArrivals':round(float(frame[LABEL].mean()),4),
                  'syntheticDemoOnly':True},ensure_ascii=False,indent=2))
