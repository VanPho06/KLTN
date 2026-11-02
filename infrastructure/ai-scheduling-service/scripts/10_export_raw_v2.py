"""Export raw EJSONL by MongoDB owner into one versioned, append-only snapshot directory."""
import argparse, hashlib, json, os, sys
from datetime import datetime,timezone
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from shms_ai_demo.generator_v2 import DEMO_DATABASES
from shms_ai_demo.validation import DB_OWNER

parser=argparse.ArgumentParser()
parser.add_argument('--snapshot',required=True,help='e.g. demo_001')
args=parser.parse_args()
if args.snapshot in ('demo_001',):
    parser.error('Không được xuất đè hoặc dùng tên của snapshot Bài 1. Hãy chọn demo_002.')
if not args.snapshot.replace('_','').replace('-','').isalnum() or len(args.snapshot)>64:
    parser.error('Tên snapshot chỉ được chứa chữ/số/_/- (tối đa 64 ký tự)')
try:
    from dotenv import load_dotenv
    from pymongo import MongoClient
    from bson.json_util import dumps,CANONICAL_JSON_OPTIONS
except ImportError as e:sys.exit(f'Thiếu thư viện: {e}. Chạy pip install -r requirements.txt')
root=Path(__file__).resolve().parents[1]
load_dotenv(root/'.env')
uri=os.getenv('SHMS_AI_DEMO_MONGO_URI','').strip()
if not uri or not (uri.startswith('mongodb://127.0.0.1:') or uri.startswith('mongodb://localhost:')):
    sys.exit('Chỉ export từ MongoDB demo local qua .env trong Bài 1')
base=root/'data'/'raw'/args.snapshot
if base.exists():sys.exit('Snapshot đã tồn tại; không ghi đè. Chọn --snapshot khác.')
# Read-only until remote collections verified; no mutation of source MongoDB.
with MongoClient(uri,serverSelectionTimeoutMS=4000) as client:
    client.admin.command('ping')
    for svc,db_name in DEMO_DATABASES.items():
        current=set(client[db_name].list_collection_names())
        expected={k for k,v in DB_OWNER.items() if v==svc}
        if not expected.issubset(current):sys.exit(f'Chưa seed đủ {db_name}: thiếu {sorted(expected-current)}')
    base.mkdir(parents=True,exist_ok=False)
    manifest={'schemaSource':'SHMS Phase6 Data Dictionary Microservices v2.0 (18-09-2026)',
        'source':'synthetic MongoDB v2 forecast-focused isolated demo (not clinical data)',
        'exportedAt':datetime.now(timezone.utc).isoformat(), 'snapshot':args.snapshot,
        'files':[]}
    for col,svc in DB_OWNER.items():
        db_name=DEMO_DATABASES[svc]
        rel=f'{svc}/{col}.jsonl'
        path=base/rel
        path.parent.mkdir(parents=True,exist_ok=True)
        digest=hashlib.sha256()
        count=0
        with path.open('wb') as stream:
            # Stable order lets SHA comparison detect unexpected changes.
            for d in client[db_name][col].find({},sort=[('_id',1)]):
                encoded=(dumps(d,json_options=CANONICAL_JSON_OPTIONS,ensure_ascii=False)+'\n').encode('utf-8')
                stream.write(encoded)
                digest.update(encoded)
                count+=1
        manifest['files'].append({'collection':col,'database':db_name,'path':rel,
                                  'count':count,'sha256':digest.hexdigest()})
        print(f'{rel}: {count}')
    (base/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding='utf-8')
print(f'Raw snapshot saved: {base}')
