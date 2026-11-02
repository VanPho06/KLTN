"""Explicit opt-in seed, isolated databases only. NEVER touches real SHMS databases."""
import argparse, os, sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from shms_ai_demo.generator_v2 import generate, DEMO_DATABASES
from shms_ai_demo.validation import validate

parser=argparse.ArgumentParser()
parser.add_argument('--confirm-demo-only',action='store_true',help='Required safety opt-in')
args=parser.parse_args()
if not args.confirm_demo_only:
    parser.error('Bạn phải thêm --confirm-demo-only sau khi kiểm tra .env')
try:
    from dotenv import load_dotenv
    from pymongo import MongoClient
    from bson.json_util import loads
    import json
except ImportError as e:
    sys.exit(f'Thiếu thư viện: {e}. Chạy pip install -r requirements.txt')
load_dotenv(Path(__file__).resolve().parents[1]/'.env')
uri=os.getenv('SHMS_AI_DEMO_MONGO_URI','').strip()
if not uri:sys.exit('SHMS_AI_DEMO_MONGO_URI chưa được cấu hình trong .env')
if uri.startswith('mongodb+srv:'):
    sys.exit('Bài 1 không cho seed MongoDB Atlas. Chỉ seed MongoDB local theo hướng dẫn.')
if not (uri.startswith('mongodb://127.0.0.1:') or uri.startswith('mongodb://localhost:')):
    sys.exit('Chỉ cho seed MongoDB local (127.0.0.1/localhost) trong Bài 1')
data=generate()
violations=validate(data)
if violations:sys.exit('Dữ liệu không hợp lệ:\n'+'\n'.join(violations[:25]))
with MongoClient(uri,serverSelectionTimeoutMS=4000) as client:
    client.admin.command('ping')
    # Fail before any insert when demo DB already has ANY collection or data.
    for db_name in DEMO_DATABASES.values():
        assert db_name.startswith('shms_ai_demo_v2_'), 'Invalid database name'
        if client[db_name].list_collection_names():
            sys.exit(f'{db_name} đã có collection; dừng an toàn, không ghi đè. Hãy dùng môi trường demo mới.')
    for service,colls in data.items():
        db_name=DEMO_DATABASES[service]
        db=client[db_name]
        for name,docs in colls.items():
            bson_docs=[loads(json.dumps(doc,ensure_ascii=False)) for doc in docs]
            db[name].insert_many(bson_docs,ordered=True)
            print(f'Created {db_name}.{name}: {len(docs)} documents')
print('Hoàn thành. Chỉ ghi vào database có tiền tố shms_ai_demo_v2_.')
