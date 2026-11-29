"""Synthetic benchmark. No DB, credentials, network or live patient data."""
import argparse, copy, csv, json, sys, time
from pathlib import Path
from collections import defaultdict
p=argparse.ArgumentParser(); p.add_argument('--root',required=True); p.add_argument('--report',required=True); a=p.parse_args()
root=Path(a.root); report=Path(a.report); report.mkdir(parents=True,exist_ok=True)
sys.path.insert(0,str(root/'infrastructure/ai-scheduling-service/src'))
from shms_ai_optimization.journey import optimize_journey, validate_scenario, verify_solution, ScenarioValidationError
from shms_ai_optimization.fcfs import schedule_fcfs, compare_reports
import ortools

def scenario(name, n=1, lag=0, horizon=180, busy=False, tight=False):
    resources=[]
    for k in ('A','B'):
        for prefix,kind in [('D','DOCTOR'),('R','ROOM'),('W','SCHEDULE')]:
            resources.append(dict(id=f'{prefix}:{k}',kind=kind,windows=[dict(start=0,end=20 if tight and k=='B' else horizon)],busyIntervals=[dict(start=0,end=30)] if busy and k=='A' and prefix=='R' else []))
    def step(k,dep):
        return dict(id=k,serviceCode='EXAM_'+k,durationMinutes=30,resultLagMinutes=lag if k=='A' else 0,dependsOn=dep,resourceBundles=[dict(id='B:'+k,resourceIds=[f'{x}:{k}' for x in ('D','R','W')])])
    return dict(scenarioId=name,anchorLocal='2026-01-01T08:00:00+07:00',horizonMinutes=horizon,resources=resources,patients=[dict(id=f'P{i+1}',arriveAtMinute=i*3,steps=[step('A',[]),step('B',['A'])]) for i in range(n)])

def metrics(s,r):
    if r['status'] not in ('OPTIMAL','FEASIBLE'): return {}
    verify_solution(s,r); vals=[]; occ=defaultdict(int)
    for p in s['patients']:
        es=[e for e in r['schedule'] if e['patientId']==p['id']]; assert len(es)==len(p['steps']); journey=max(e['endMinute'] for e in es)-p['arriveAtMinute']; initial=min(e['startMinute'] for e in es)-p['arriveAtMinute']; nonservice=journey-sum(e['endMinute']-e['startMinute'] for e in es); vals.append((journey,initial,nonservice))
        for e in es:
            for rid in e['resourceIds']: occ[rid]+=e['durationMinutes']
    total=sum(v[0] for v in vals); total_non=sum(v[2] for v in vals)
    # Scheduled work / offered availability, excluding schedule tokens to avoid double count. Fixed occupancy not counted in numerator.
    physical=[r for r in s['resources'] if r['kind'] in ('DOCTOR','ROOM')]; denom=sum(w['end']-w['start'] for r in physical for w in r['windows']); use=sum(occ[r['id']] for r in physical)
    return dict(totalJourneyMinutes=total,meanJourneyMinutes=total/len(vals),totalNonServiceMinutes=total_non,meanNonServiceMinutes=total_non/len(vals),maxNonServiceMinutes=max(v[2] for v in vals),meanInitialWaitMinutes=sum(v[1] for v in vals)/len(vals),maxInitialWaitMinutes=max(v[1] for v in vals),makespanMinute=max(e['endMinute'] for e in r['schedule']),scheduledPhysicalUtilizationPct=100*use/denom,constraintViolations=0)

cases=[scenario('BASIC_1'),scenario('CONTENTION_6',6,horizon=300),scenario('RESULT_GATE_3',3,lag=15,horizon=240),scenario('FIXED_BUSY_3',3,busy=True,horizon=240),scenario('INFEASIBLE_WINDOW',tight=True)]
# Same arrival, flexible step ordering + narrow early B window: greedy A-first misses B, CP-SAT must find B-first.
s= scenario('ORDER_CHOICE'); s['patients'][0]['steps'][1]['dependsOn']=[]; next(r for r in s['resources'] if r['id']=='W:B')['windows']=[dict(start=0,end=30)]; cases.append(s)
s=scenario('COMPLETION_TRADEOFF',3,horizon=240)
for i,p in enumerate(s['patients']):
    p['arriveAtMinute']=0; p['steps']=p['steps'][:1]; p['steps'][0]['durationMinutes']=90 if i==0 else 30
cases.append(s)
results=[]; benchmark=[]; details=[]
for i,s in enumerate(cases,1):
    start=time.perf_counter(); state='PASS'; detail=''
    try:
        t=time.perf_counter(); fc=schedule_fcfs(copy.deepcopy(s)); ft=(time.perf_counter()-t)*1000
        t=time.perf_counter(); cp=optimize_journey(copy.deepcopy(s),max_seconds=3.0); ct=(time.perf_counter()-t)*1000
        fm=metrics(s,fc); cm=metrics(s,cp)
        for method,res,m,ms in [('FCFS',fc,fm,ft),('CP_SAT',cp,cm,ct)]: benchmark.append(dict(scenario=s['scenarioId'],method=method,status=res['status'],patients=len(s['patients']),runtimeMs=round(ms,3),objectiveValue=res.get('objectiveValue'),bestObjectiveBound=res.get('bestObjectiveBound'),**m));
        comparison=compare_reports(s,cp,fc) if cp['status'] in ('OPTIMAL','FEASIBLE') else {'comparable':False,'reason':'CP-SAT has no feasible solution'}
        details.append(dict(scenario=s,fcfs=fc,cpSat=cp,fcfsMetrics=fm,cpSatMetrics=cm,comparison=comparison))
        if s['scenarioId']=='INFEASIBLE_WINDOW': assert cp['status']=='INFEASIBLE',cp['status']; assert not cm
        else:
            assert cp['status'] in ('OPTIMAL','FEASIBLE'),cp['status']; assert cm['constraintViolations']==0
            if s['scenarioId']=='BASIC_1': assert cp['status']=='OPTIMAL' and cm['totalJourneyMinutes']==60
            if s['scenarioId']=='ORDER_CHOICE': assert fc['status']=='UNSCHEDULED' and cm['totalJourneyMinutes']==60
            if s['scenarioId']=='COMPLETION_TRADEOFF': assert cp['status']=='OPTIMAL' and fm['totalJourneyMinutes']==360 and cm['totalJourneyMinutes']==240
            if fm and cp['status']=='OPTIMAL':
                # Compare actual weighted objective, not an unsupported guarantee about every individual metric.
                fobj=100*fm['totalJourneyMinutes']+sum(e['startMinute']-next(p['arriveAtMinute'] for p in s['patients'] if p['id']==e['patientId']) for e in fc['schedule']); assert cp['objectiveValue']<=fobj+1e-6
    except Exception as e: state='FAIL'; detail=f'{type(e).__name__}: {e}'[:400]
    results.append(dict(id=f'ALG-{i:03d}',status=state,detail=detail,durationMs=round((time.perf_counter()-start)*1000)))
for i,mut in enumerate(['cycle','unknown','duplicate','overlap','bool'],8):
    s=scenario('INVALID'); st=s['patients'][0]['steps'];
    if mut=='cycle': st[0]['dependsOn']=['B']
    elif mut=='unknown': st[1]['dependsOn']=['MISSING']
    elif mut=='duplicate': st[0]['resourceBundles'][0]['resourceIds']=['D:A','R:A','R:A']
    elif mut=='overlap': s['resources'][0]['windows']=[dict(start=0,end=50),dict(start=40,end=60)]
    else: st[0]['durationMinutes']=True
    try: validate_scenario(s); state='FAIL'; detail='Invalid scenario accepted'
    except ScenarioValidationError: state='PASS'; detail=''
    except Exception as e: state='FAIL'; detail=str(e)[:400]
    results.append(dict(id=f'ALG-{i:03d}',status=state,detail=detail,durationMs=0))
fields=list(dict.fromkeys(k for b in benchmark for k in b));
with (report/'benchmark.csv').open('w',encoding='utf-8-sig',newline='') as f:
    w=csv.DictWriter(f,fieldnames=fields); w.writeheader(); w.writerows(benchmark)
(report/'benchmark.json').write_text(json.dumps(dict(ortoolsVersion=ortools.__version__,baseline='repository schedule_fcfs (greedy FCFS per ready step); not production queue policy',results=details),indent=2),encoding='utf-8')
(report/'solver-results.json').write_text(json.dumps(results,indent=2),encoding='utf-8')
for r in results: print(r['status'],r['id'],r['detail'])
raise SystemExit(1 if any(r['status']!='PASS' for r in results) else 0)
