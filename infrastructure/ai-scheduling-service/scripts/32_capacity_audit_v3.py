"""Read-only offline audit of completed V2 research output; writes only new JSON report."""
import argparse,json,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'src'))
from shms_ai_optimization.capacity_v3 import capacity_diagnostics
from shms_ai_optimization.journey import validate_scenario
from shms_ai_optimization.evaluation_v2 import compare_pair,scenario_hash

def main():
    parser=argparse.ArgumentParser();parser.add_argument('run',type=Path);parser.add_argument('--output',required=True,type=Path);a=parser.parse_args()
    rows=[]
    for path in sorted(a.run.glob('*/scenario.json')):
        scenario=json.loads(path.read_text(encoding='utf8'));validate_scenario(scenario)
        comparison=json.loads((path.parent/'comparison.json').read_text(encoding='utf8'))
        cp=json.loads((path.parent/'cp-sat.json').read_text(encoding='utf8'));fcfs=json.loads((path.parent/'fcfs.json').read_text(encoding='utf8'))
        verified=compare_pair(scenario,cp,fcfs,comparison['cpSatRuntimeSeconds'],comparison['fcfsRuntimeSeconds'])
        if verified!=comparison: raise ValueError('Stored comparison differs: '+scenario['scenarioId'])
        rows.append({'scenarioId':scenario['scenarioId'],'scenarioSha256':scenario_hash(scenario),'cpSatStatus':cp['status'],'fcfsStatus':fcfs['status'],**capacity_diagnostics(scenario)})
    if not rows: raise ValueError('No scenario.json found')
    with a.output.open('x',encoding='utf8') as f:json.dump({'syntheticOnly':True,'cases':rows},f,indent=2,ensure_ascii=False)
    print('CAPACITY_AUDIT_OK',len(rows))
if __name__=='__main__':main()
