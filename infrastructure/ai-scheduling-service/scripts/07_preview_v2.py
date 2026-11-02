"""Preview dataset WITHOUT connecting to MongoDB or changing SHMS."""
import json, sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from shms_ai_demo.generator_v2 import generate,counts,DEMO_DATABASES

data=generate()
print('=== SHMS AI: SYNTHETIC DATA V2 PREVIEW (NO DB WRITES) ===')
print(json.dumps(counts(data),ensure_ascii=False,indent=2))
for svc,collection in [('S2','appointments'),('S4','diagnostic_tasks')]:
    print(f'\nExample {DEMO_DATABASES[svc]}.{collection}:')
    print(json.dumps(data[svc][collection][0],ensure_ascii=False,indent=2))
