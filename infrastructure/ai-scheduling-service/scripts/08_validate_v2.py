"""Check domain invariants on synthetically generated documents without MongoDB."""
import json,sys
from pathlib import Path
from collections import Counter
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from shms_ai_demo.generator_v2 import generate
from shms_ai_demo.validation import validate

data=generate()
errors=validate(data)
report={'valid':not errors,'violations':errors,'appointmentStatusCounts':dict(Counter(a['status'] for a in data['S2']['appointments']))}
print(json.dumps(report,ensure_ascii=False,indent=2))
if errors:sys.exit(1)
