"""Bài 5A: audit processed snapshot before demo ML training."""
import argparse
import json
from pathlib import Path
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
from shms_ai_training.noshow import SplitConfig, build_audit, read_processed


def main():
    ap=argparse.ArgumentParser()
    ap.add_argument('--snapshot',default='demo_002')
    args=ap.parse_args()
    root=Path(__file__).resolve().parents[1]
    df,lineage,raw_sha=read_processed(root,args.snapshot)
    report=build_audit(df,SplitConfig(),args.snapshot)
    report['rawManifestSha256']=raw_sha
    report['previousLineageTrainingReady']=lineage.get('TRAINING_READY')
    outfile=root/'data'/'reports'/f'{args.snapshot}_training_audit.json'
    outfile.parent.mkdir(parents=True,exist_ok=True)
    outfile.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps({'snapshot':args.snapshot,'auditReport':str(outfile),
         'experimentAllowed':report['experimentAllowed'],
         'productionReady':report['productionReady'],
         'splitCounts':report.get('splitCounts',{}),'errors':report['errors']},
         ensure_ascii=False,indent=2))
    if not report['experimentAllowed']:
        raise SystemExit(1)

if __name__=='__main__':main()
