"""Basic EDA without mutating raw snapshot. Standard library only."""
import argparse,hashlib,json,sys
from collections import Counter
from pathlib import Path
parser=argparse.ArgumentParser()
parser.add_argument('--snapshot',required=True)
args=parser.parse_args()
root=Path(__file__).resolve().parents[1]
base=root/'data'/'raw'/args.snapshot
manifest_path=base/'manifest.json'
if not manifest_path.exists():sys.exit(f'Snapshot không tồn tại: {manifest_path}')
manifest=json.loads(manifest_path.read_text(encoding='utf-8'))
report={'snapshot':args.snapshot,'source':manifest.get('source'), 'collections':{},'appointmentStatusCounts':{},'errors':[]}
for meta in manifest['files']:
    path=base/meta['path']
    if not path.exists():report['errors'].append(f'Missing {meta["path"]}');continue
    raw=path.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=meta['sha256']:
        report['errors'].append(f'SHA mismatch: {meta["path"]}')
    rows=[json.loads(s) for s in raw.decode('utf-8').splitlines() if s.strip()]
    if len(rows)!=meta['count']:
        report['errors'].append(f'Row count mismatch: {meta["path"]}')
    report['collections'][meta['path']]={'rows':len(rows),
        'missingCreatedAt':sum('createdAt' not in r for r in rows)}
    if meta['collection']=='appointments':
        report['appointmentStatusCounts']=dict(Counter(r.get('status','UNKNOWN') for r in rows))
        complete=set(['COMPLETED','NO_SHOW'])
        labeled=[r for r in rows if r.get('status') in complete]
        report['noShowLabeledRows']=len(labeled)
        report['noShowCount']=sum(r['status']=='NO_SHOW' for r in labeled)
        report['noShowRateAmongCompletedOrNoShow']=round(report['noShowCount']/len(labeled),4) if labeled else None
path=root/'data'/'reports'/f'{args.snapshot}_eda.json'
path.parent.mkdir(parents=True,exist_ok=True)
path.write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(report,ensure_ascii=False,indent=2))
if report['errors']:sys.exit(1)
