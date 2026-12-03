"""Paired evaluation on the same scenario; read-only, no patient identifiers in summary.
Uses existing CP-SAT and step-ready FCFS; all numerical metrics are derived from verified schedules.
"""
from __future__ import annotations
from hashlib import sha256
import json
from math import isfinite
from time import perf_counter

FEASIBLE = {'OPTIMAL', 'FEASIBLE'}
OBJECTIVE = '100 * sum(patient.finish - patient.arrival) + sum(step.start - patient.arrival)'

def scenario_hash(scenario):
    return sha256(json.dumps(scenario, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode('utf8')).hexdigest()

def check(ok, message):
    if not ok:
        raise ValueError(message)

def verified_metrics(scenario, report):
    """Explicit checks, not assert: fail even under optimized Python."""
    check(report.get('scenarioId') == scenario['scenarioId'], 'Scenario mismatch')
    check(report.get('status') in FEASIBLE, 'No complete feasible solution')
    patients = {p['id']: p for p in scenario['patients']}
    specs = {(p['id'], s['id']): s for p in patients.values() for s in p['steps']}
    resources = {r['id']: r for r in scenario['resources']}
    events = report['schedule']; by_key = {}; busy = {r: [] for r in resources}; by_patient = {p: [] for p in patients}
    check(len(events) == len(specs), 'Incomplete schedule')
    for e in events:
        key = (e['patientId'], e['stepId']); check(key in specs and key not in by_key, 'Unknown or duplicate step')
        spec = specs[key]; p = patients[key[0]]; start, end = e['startMinute'], e['endMinute']
        check(type(start) is int and type(end) is int and p['arriveAtMinute'] <= start < end <= scenario['horizonMinutes'], 'Invalid minute')
        check(end-start == spec['durationMinutes'] and e['durationMinutes'] == spec['durationMinutes'] and e['serviceCode'] == spec['serviceCode'], 'Wrong service/duration')
        check(e.get('resultLagMinutes', 0) == spec.get('resultLagMinutes', 0), 'Wrong result lag')
        if 'resourceBundles' in spec:
            bundle = next((b for b in spec['resourceBundles'] if b['id'] == e.get('resourceBundleId')), None)
            check(bundle is not None and e.get('resourceIds') == bundle['resourceIds'], 'Wrong resource bundle')
            ids = bundle['resourceIds']
            check([r for r in ids if resources[r]['kind'] == 'DOCTOR'] == [e['resourceId']] and e.get('requiredResourceIds') == [], 'Wrong bundle doctor')
        else:
            check(e['resourceId'] in spec['allowedResourceIds'] and e.get('requiredResourceIds') == spec.get('requiredResourceIds', []) and 'resourceIds' not in e and 'resourceBundleId' not in e, 'Wrong resource assignment')
            ids = [e['resourceId'], *spec.get('requiredResourceIds', [])]
        for rid in ids:
            r = resources[rid]
            check(any(w['start'] <= start and end <= w['end'] for w in r['windows']), 'Outside resource window')
            check(all(end <= w['start'] or w['end'] <= start for w in r.get('busyIntervals', [])), 'Overlaps fixed occupancy')
            busy[rid].append((start,end))
        by_key[key] = e; by_patient[key[0]].append(e)
    for key, spec in specs.items():
        for dep in spec.get('dependsOn', []):
            prev = (key[0], dep)
            check(by_key[key]['startMinute'] >= by_key[prev]['endMinute'] + specs[prev].get('resultLagMinutes', 0), 'Precedence/result gate violated')
    for intervals in [*busy.values(), *[[(e['startMinute'],e['endMinute']) for e in es] for es in by_patient.values()]]:
        ordered = sorted(intervals)
        check(all(a[1] <= b[0] for a,b in zip(ordered, ordered[1:])), 'Overlapping resource or patient')
    journeys=[]; waits=[]; nonservice=[]; ends=[]; tie=0; expected_metrics={}
    for pid,p in patients.items():
        es=by_patient[pid]; arr=p['arriveAtMinute']; first=min(e['startMinute'] for e in es); finish=max(e['endMinute'] for e in es)
        j=finish-arr; w=first-arr; ns=j-sum(e['durationMinutes'] for e in es)
        journeys.append(j); waits.append(w); nonservice.append(ns); ends.append(finish)
        tie += sum(e['startMinute']-arr for e in es)
        expected_metrics[pid]={'arriveAtMinute':arr,'firstServiceMinute':first,'finishMinute':finish,'journeyMinutes':j,'initialWaitMinutes':w,'nonServiceMinutes':ns}
    given=report.get('patientMetrics',[])
    check(len(given)==len(expected_metrics) and {r['patientId'] for r in given}==set(expected_metrics), 'Incomplete patient metrics')
    for r in given:
        check(all(r.get(k)==v for k,v in expected_metrics[r['patientId']].items()), 'Incorrect patient metrics')
    objective=100*sum(journeys)+tie
    check(type(report.get('objectiveValue')) in (int,float) and isfinite(report['objectiveValue']) and abs(report['objectiveValue']-objective)<1e-6, 'Objective mismatch')
    # Utilization is planned service / available window minutes after subtracting fixed occupancy, by resource kind.
    utilization={}
    for rid,r in resources.items():
        if r.get('kind')=='SCHEDULE': continue # virtual slot resource, not physical utilization
        capacity=sum(w['end']-w['start'] for w in r['windows'])
        blocked=sum(max(0,min(w['end'],b['end'])-max(w['start'],b['start'])) for w in r['windows'] for b in r.get('busyIntervals',[]))
        k=r.get('kind','OTHER'); row=utilization.setdefault(k,{'plannedMinutes':0,'availableMinutes':0})
        row['plannedMinutes']+=sum(b-a for a,b in busy[rid]); row['availableMinutes']+=capacity-blocked
    for row in utilization.values():
        row['percent']=round(100*row['plannedMinutes']/row['availableMinutes'],4) if row['availableMinutes'] else None
    return {'patients':len(patients),'steps':len(events),'constraintViolations':0,'totalJourneyMinutes':sum(journeys),'meanJourneyMinutes':round(sum(journeys)/len(journeys),4),'totalNonServiceMinutes':sum(nonservice),'meanInitialWaitMinutes':round(sum(waits)/len(waits),4),'maxInitialWaitMinutes':max(waits),'maxJourneyMinutes':max(journeys),'makespanMinute':max(ends),'spanMinutes':max(ends)-min(p['arriveAtMinute'] for p in patients.values()),'objectiveValue':objective,'utilizationByKind':utilization}

def compare_pair(scenario, cp, fcfs, cp_seconds, fcfs_seconds):
    check(cp.get('scenarioId')==fcfs.get('scenarioId')==scenario['scenarioId'], 'Scenario mismatch')
    check(cp['status'] in ('OPTIMAL','FEASIBLE','INFEASIBLE','UNKNOWN'), 'Unexpected CP-SAT status')
    check(fcfs['status'] in ('FEASIBLE','UNSCHEDULED'), 'Unexpected FCFS status')
    a=verified_metrics(scenario,cp) if cp['status'] in FEASIBLE else None
    b=verified_metrics(scenario,fcfs) if fcfs['status'] in FEASIBLE else None
    check(not (cp['status']=='INFEASIBLE' and b is not None), 'Contradictory feasibility')
    bound=cp.get('bestObjectiveBound') if a else None
    gap=None
    if bound is not None:
        check(type(bound) in (int,float) and isfinite(bound) and bound<=a['objectiveValue']+1e-6, 'Invalid objective bound')
        gap=round(max(0, a['objectiveValue']-bound)/max(1,abs(a['objectiveValue']))*100,6)
        check(cp['status']!='OPTIMAL' or gap<=0.000001, 'Optimal status contradicts bound')
    comparable=a is not None and b is not None
    reduction=round(100*(b['totalJourneyMinutes']-a['totalJourneyMinutes'])/b['totalJourneyMinutes'],4) if comparable else None
    return {'schemaVersion':'shms.ai.paired-evaluation.v2','scenarioSha256':scenario_hash(scenario),'objectiveDefinition':OBJECTIVE,'baselinePolicy':'greedy_fcfs_step_ready','comparable':comparable,'cpSatStatus':cp['status'],'fcfsStatus':fcfs['status'],'cpSatRuntimeSeconds':round(cp_seconds,6),'fcfsRuntimeSeconds':round(fcfs_seconds,6),'cpSat':a,'fcfs':b,'bestObjectiveBound':bound,'relativeGapPercent':gap,'totalJourneyReductionPercent':reduction,'reason':None if comparable else 'NO_PAIRED_COMPLETE_SCHEDULE','noWrites':True}

def solve_pair(scenario, max_seconds=3.0):
    from shms_ai_optimization.journey import validate_scenario, optimize_journey
    from shms_ai_optimization.fcfs import schedule_fcfs
    validate_scenario(scenario)
    start=perf_counter(); cp=optimize_journey(scenario,max_seconds=max_seconds); cp_time=perf_counter()-start
    start=perf_counter(); fcfs=schedule_fcfs(scenario); fcfs_time=perf_counter()-start
    return cp,fcfs,compare_pair(scenario,cp,fcfs,cp_time,fcfs_time)
