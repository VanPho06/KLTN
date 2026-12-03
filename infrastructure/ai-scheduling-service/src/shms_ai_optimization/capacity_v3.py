"""Conservative necessary capacity tests, independent of OR-Tools. No I/O."""
from collections import defaultdict

def _union(intervals):
    out=[]
    for lo,hi in sorted(intervals):
        if out and lo<=out[-1][1]: out[-1][1]=max(hi,out[-1][1])
        else: out.append([lo,hi])
    return out

def free_minutes(resource):
    windows=_union((w['start'],w['end']) for w in resource['windows'])
    busy=_union((w['start'],w['end']) for w in resource.get('busyIntervals',[]))
    return sum(hi-lo-sum(max(0,min(hi,b)-max(lo,a)) for a,b in busy) for lo,hi in windows)

def capacity_diagnostics(scenario):
    """Each step must consume one resource from each selected mandatory group.
    Group demand is a lower bound and pooled free minutes an upper bound.
    A deficit proves infeasibility; no deficit does NOT prove feasibility.
    Assumes scenario already validated by existing validate_scenario.
    """
    resources={r['id']:r for r in scenario['resources']}; groups=defaultdict(int)
    for patient in scenario['patients']:
        for step in patient['steps']:
            mandatory=set()
            if 'resourceBundles' in step:
                bundles=step['resourceBundles']
                kinds=set.intersection(*[{resources[x].get('kind','OTHER') for x in b['resourceIds']} for b in bundles])
                for kind in kinds:
                    ids=tuple(sorted({x for b in bundles for x in b['resourceIds'] if resources[x].get('kind','OTHER')==kind}))
                    mandatory.add(ids)
            else:
                mandatory.add(tuple(sorted(step['allowedResourceIds'])))
                mandatory.update((x,) for x in step.get('requiredResourceIds',[]))
            for group in mandatory: groups[group]+=step['durationMinutes']
    output=[]
    for group,demand in sorted(groups.items()):
        capacity=sum(free_minutes(resources[r]) for r in group)
        output.append({'resources':list(group),'requiredMinutes':demand,'availableMinutesUpperBound':capacity,'deficitMinutes':max(0,demand-capacity)})
    return {'provenCapacityInfeasible':any(r['deficitMinutes']>0 for r in output),'groups':output,'note':'Necessary capacity bound only; zero deficit is not proof of feasibility.'}
