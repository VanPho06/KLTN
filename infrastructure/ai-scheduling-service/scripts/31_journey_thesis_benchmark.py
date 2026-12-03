"""Reproducible offline experiment for thesis. Synthetic scenarios only; no network, DB, or booking writes."""
from __future__ import annotations
import argparse, csv, json, platform, random, sys, subprocess
from datetime import datetime, timezone
from pathlib import Path
from statistics import mean, median
from hashlib import sha256
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'src'))
from shms_ai_optimization.evaluation_v2 import solve_pair, scenario_hash, FEASIBLE
from shms_ai_optimization.benchmark import make_stress_scenario

from shms_ai_optimization.slot_scenario_v2 import slot_scenario

def write_json(path,data):
    path.write_text(json.dumps(data,ensure_ascii=False,indent=2,allow_nan=False)+'\n',encoding='utf8')

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--loads',default='5,10,20,30,40');p.add_argument('--repetitions',type=int,default=3);p.add_argument('--seed',type=int,default=2026);p.add_argument('--max-seconds',type=float,default=5.0)
    args=p.parse_args()
    try: loads=[int(x) for x in args.loads.split(',')]
    except ValueError: p.error('loads must be integers')
    if not loads or len(loads)!=len(set(loads)) or not all(2<=x<=40 for x in loads):p.error('unique loads 2..40, existing solver max 100 steps')
    if not 1<=args.repetitions<=20 or not 0<=args.seed<2**31 or not .1<=args.max_seconds<=120:p.error('invalid repetitions/seed/time budget')
    import ortools
    stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    folder=ROOT/'data'/'reports'/'thesis-v2'/stamp;folder.mkdir(parents=True,exist_ok=False)
    code_paths=[ROOT/'src/shms_ai_optimization'/x for x in ['journey.py','fcfs.py','benchmark.py','evaluation_v2.py','slot_scenario_v2.py']]+[Path(__file__).resolve()]
    try: commit=subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True,stderr=subprocess.DEVNULL).strip()
    except (OSError,subprocess.CalledProcessError):commit=None
    config={'seed':args.seed,'loads':loads,'repetitions':args.repetitions,'maxSecondsPerCpSat':args.max_seconds,'python':platform.python_version(),'ortools':ortools.__version__,'platform':platform.platform(),'gitHead':commit,'sourceSha256':{str(x.relative_to(ROOT)):sha256(x.read_bytes()).hexdigest() for x in code_paths},'syntheticOnly':True,'completed':False}
    write_json(folder/'manifest.json',config)
    cases=[]
    for name in ('BASIC_5','BUSY_2','CONTENTION_6','INFEASIBLE_WINDOW','RESOURCE_BUNDLE_2','RESULT_GATE_3'):
        file=ROOT/'scenarios/journey'/f'{name}.json';cases.append(('fixture',json.loads(file.read_text(encoding='utf8'))))
    for n in loads:
        for rep in range(1,args.repetitions+1):
            cases.append(('mixed-research',make_stress_scenario(patients=n,repetition=rep,seed=args.seed)))
            cases.append(('slot-bundle',slot_scenario(n,rep,args.seed)))
    rows=[]
    for index,(family,s) in enumerate(cases,1):
        case=folder/f'{index:03d}_{s["scenarioId"]}';case.mkdir();write_json(case/'scenario.json',s)
        cp,fcfs,c=solve_pair(s,args.max_seconds);write_json(case/'cp-sat.json',cp);write_json(case/'fcfs.json',fcfs);write_json(case/'comparison.json',c)
        row={'family':family,'scenarioId':s['scenarioId'],'scenarioSha256':scenario_hash(s),'patients':len(s['patients']),'steps':sum(len(p['steps']) for p in s['patients']),**{k:c[k] for k in ('cpSatStatus','fcfsStatus','comparable','cpSatRuntimeSeconds','fcfsRuntimeSeconds','relativeGapPercent','totalJourneyReductionPercent')}}
        for prefix in ('cpSat','fcfs'):
            for key in ('totalJourneyMinutes','totalNonServiceMinutes','meanInitialWaitMinutes','maxInitialWaitMinutes','maxJourneyMinutes','spanMinutes','constraintViolations','objectiveValue'):
                row[prefix+'_'+key]=c[prefix][key] if c[prefix] else None
        rows.append(row);print(s['scenarioId'],row['fcfsStatus'],row['cpSatStatus'],row['totalJourneyReductionPercent'],flush=True)
    with (folder/'per_scenario.csv').open('w',encoding='utf-8-sig',newline='') as fp:
        writer=csv.DictWriter(fp,fieldnames=list(rows[0]));writer.writeheader();writer.writerows(rows)
    groups=[]
    for family,n in sorted({(r['family'],r['patients']) for r in rows}):
        subset=[r for r in rows if r['family']==family and r['patients']==n]; paired=[r['totalJourneyReductionPercent'] for r in subset if r['comparable']]
        groups.append({'family':family,'patients':n,'cases':len(subset),'paired':len(paired),'cpSatFeasible':sum(r['cpSatStatus'] in FEASIBLE for r in subset),'cpSatOptimal':sum(r['cpSatStatus']=='OPTIMAL' for r in subset),'fcfsFeasible':sum(r['fcfsStatus']=='FEASIBLE' for r in subset),'cpSatStatusCounts':{s:sum(r['cpSatStatus']==s for r in subset) for s in ('OPTIMAL','FEASIBLE','INFEASIBLE','UNKNOWN')},'meanReductionPercent':round(mean(paired),4) if paired else None,'medianReductionPercent':round(median(paired),4) if paired else None,'minReductionPercent':min(paired) if paired else None,'maxReductionPercent':max(paired) if paired else None,'worseCases':sum(x<0 for x in paired),'meanCpSeconds':round(mean(r['cpSatRuntimeSeconds'] for r in subset),6)})
    write_json(folder/'summary.json',{'groups':groups,'totalCases':len(rows),'pairedCases':sum(r['comparable'] for r in rows),'syntheticOnly':True,'notes':['Only complete feasible pairs contribute to reduction; retain every status.','Slot-bundle family is a synthetic approximation of the operational pilot, not real patient data.','Result wait is included in non-service minutes; final result lag without dependent step is not counted by existing objective.','No clinical outcome or real-world improvement claim.']})
    lines=['# SHMS – Paired benchmark V2','', 'Synthetic only; no real patient data. Negative reduction means CP-SAT was worse.','', '| Dataset | Patients | Cases | Paired | CP feasible | FCFS feasible | Mean reduction % |','|---|---:|---:|---:|---:|---:|---:|']
    for g in groups:lines.append(f"| {g['family']} | {g['patients']} | {g['cases']} | {g['paired']} | {g['cpSatFeasible']} | {g['fcfsFeasible']} | {g['meanReductionPercent'] if g['meanReductionPercent'] is not None else 'N/A'} |")
    (folder/'summary.md').write_text('\n'.join(lines)+'\n',encoding='utf8')
    config['completed']=True;write_json(folder/'manifest.json',config);print('Reports:',folder)
if __name__=='__main__':main()
