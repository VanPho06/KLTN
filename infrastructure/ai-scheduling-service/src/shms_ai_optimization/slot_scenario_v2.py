"""Synthetic slot workload; no PHI or live data."""
import random

def slot_scenario(n,rep,seed):
    rng=random.Random(seed+rep*100003+n*409)
    resources=[]; bundles={}
    for spec in ('A','B'):
        bundles[spec]=[]
        for index in (1,2):
            d=f'D_{spec}{index}'; r=f'R_{spec}{index}'; w=f'W_{spec}{index}'
            # Shared fixed occupancy; all candidate windows preserve exact 30-minute boundaries.
            fixed=[{'start':180,'end':210}] if index==1 else []
            resources.extend([{'id':d,'kind':'DOCTOR','windows':[{'start':0,'end':540}],'busyIntervals':fixed}, {'id':r,'kind':'ROOM','windows':[{'start':0,'end':540}],'busyIntervals':fixed}, {'id':w,'kind':'SCHEDULE','windows':[{'start':t,'end':t+30} for t in range(0,540,30) if t!=180 or index!=1]}])
            bundles[spec].append({'id':f'B_{spec}{index}','resourceIds':[d,r,w]})
    patients=[]
    for i in range(n):
        order=['A','B'] if rng.randrange(2)==0 else ['B','A']
        steps=[{'id':s,'serviceCode':f'EXAM_{s}','durationMinutes':30,'resourceBundles':bundles[s],'dependsOn':([order[0]] if j==1 and i%3==0 else []),'resultLagMinutes':0} for j,s in enumerate(order)]
        patients.append({'id':f'P{i+1:03d}','arriveAtMinute':rng.choice([0,5,15,30,45]),'steps':steps})
    return {'scenarioId':f'SLOT_L{n}_R{rep}','anchorLocal':'2026-10-21T08:00:00+07:00','horizonMinutes':540,'resources':resources,'patients':patients}

