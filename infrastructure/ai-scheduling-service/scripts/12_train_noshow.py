"""Bài 5B: reproducible synthetic No-Show classification experiment."""
import argparse
import hashlib
import json
from datetime import datetime,timezone
from pathlib import Path
import joblib
from shms_ai_training.noshow import SplitConfig,read_processed,train_models


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('--snapshot',default='demo_002')
    args=ap.parse_args()
    root=Path(__file__).resolve().parents[1]
    frame,lineage,raw_sha=read_processed(root,args.snapshot)
    cfg=SplitConfig()
    model,metrics=train_models(frame,cfg,args.snapshot)
    output=root/'artifacts'/'noshow'/f'{args.snapshot}_experiment_v1'
    if output.exists():
        raise SystemExit('Đã có artifact, không ghi đè: '+str(output))
    output.mkdir(parents=True,exist_ok=False)
    joblib.dump(model,output/'model.joblib')
    metrics['createdAtUtc']=datetime.now(timezone.utc).isoformat()
    metrics['sourceRawManifestSha256']=raw_sha
    metrics['sourceLineageSha256']=hashlib.sha256((root/'data'/'processed'/args.snapshot/'lineage.json').read_bytes()).hexdigest()
    (output/'metrics.json').write_text(json.dumps(metrics,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'artifactDir':str(output),'selectedModel':metrics['selectedModel'],
        'validationModels':metrics['validationModels'],
        'heldOutTest':metrics['heldOutTest'],
        'syntheticDemoOnly':True},ensure_ascii=False,indent=2))

if __name__=='__main__':main()
