"""Static contract and cross-document invariant checks for synthetic SHMS baseline.

These checks do not replace Mongoose schema validation or service business logic.
"""
from __future__ import annotations
import json
from datetime import datetime, timezone
from pathlib import Path
from .generator import DEMO_DATABASES

CONTRACT_PATH=Path(__file__).resolve().parents[2]/'docs'/'schema_v2_selected_fields.json'
DB_OWNER={
    'patients':'S1', 'staff':'S1',
    'facilities':'S2','departments':'S2','specialties':'S2','rooms':'S2',
    'service_catalogs':'S2','doctor_schedules':'S2','appointment_slots':'S2',
    'appointments':'S2','visits':'S2','queue_entries':'S2','queue_events':'S2',
    'diagnostic_orders':'S4','diagnostic_tasks':'S4','diagnostic_results':'S4','result_versions':'S4',
}
ALLOWED={
    ('appointments','status'):{'REQUESTED','CONFIRMED','CHECKED_IN','COMPLETED','CANCELLED','NO_SHOW','RESCHEDULED'},
    ('visits','status'):{'CHECKED_IN','WAITING','IN_EXAMINATION','WAITING_RESULTS','CLINICALLY_COMPLETED','CLOSED','CANCELLED'},
    ('queue_entries','status'):{'WAITING','CALLED','IN_SERVICE','DONE','ABSENT','CANCELLED'},
    ('queue_events','eventType'):{'ENQUEUED','CALLED','RECALLED','MARKED_ABSENT','SERVICE_STARTED','COMPLETED','CANCELLED'},
    ('diagnostic_tasks','status'):{'REQUESTED','ACCEPTED','IN_PROGRESS','RESULT_READY','RELEASED','REJECTED','CANCELLED'},
    ('diagnostic_results','status'):{'DRAFT','FINALIZED','RELEASED','AMENDED','CANCELLED'},
    ('diagnostic_orders','status'):{'DRAFT','SUBMITTED','PARTIALLY_COMPLETED','COMPLETED','CANCELLED'},
    ('service_catalogs','serviceType'):{'EXAM','LAB','IMAGING','PROCEDURE','TELECONSULT','OTHER'},
    ('rooms','roomType'):{'CONSULTATION','LAB','IMAGING','PROCEDURE','TELECONSULT','PHARMACY','CASHIER'},
}


def ref(x):
    return x['$oid'] if isinstance(x,dict) and '$oid' in x else None


def instant(x):
    """Parse ISO $date in generator's Extended JSON; 0 offset is accepted."""
    if not x:return None
    value=x.get('$date') if isinstance(x,dict) else None
    if isinstance(value,dict):
        ms=int(value.get('$numberLong','0'))
        return datetime.fromtimestamp(ms/1000,tz=timezone.utc)
    if isinstance(value,str):return datetime.fromisoformat(value.replace('Z','+00:00'))
    return None


def validate(data:dict[str,dict[str,list[dict]]])->list[str]:
    contract=json.loads(CONTRACT_PATH.read_text(encoding='utf-8'))
    errs=[]
    def check(ok,reason):
        if not ok:errs.append(reason)
    indexed={}
    for name,owner in DB_OWNER.items():
        if name not in data.get(owner,{}):
            errs.append(f'Missing collection {owner}.{name}')
            continue
        docs=data[owner][name]
        index={}
        fields=contract[name]['fields']
        known=set(fields)
        for i,d in enumerate(docs):
            prefix=f'{name}[{i}]'
            for key,spec in fields.items():
                if spec['required']=='Có' and key not in d:errs.append(f'{prefix}: required field {key} missing')
            for key in d:
                if key not in known:errs.append(f'{prefix}: field {key} not in v2.0')
            for key,spec in fields.items():
                if key not in d or d[key] is None:continue
                typ=spec['bson']
                v=d[key]
                if typ=='ObjectId':check(ref(v) is not None,f'{prefix}.{key} must be EJSON ObjectId')
                elif typ=='Date':check(instant(v) is not None,f'{prefix}.{key} must be EJSON Date')
                elif typ=='Int32':check(type(v) is int and -(2**31)<=v<2**31,f'{prefix}.{key} must be BSON Int32 range')
                elif typ=='String':check(isinstance(v,str),f'{prefix}.{key} must be String')
                elif typ=='Boolean':check(type(v) is bool,f'{prefix}.{key} must be Boolean')
                elif typ=='Document':check(isinstance(v,dict),f'{prefix}.{key} must be Document')
                elif typ.startswith('Array'):check(isinstance(v,list),f'{prefix}.{key} must be Array')
                if (name,key) in ALLOWED and isinstance(v,str):check(v in ALLOWED[name,key],f'{prefix}.{key} invalid enum: {v}')
            oid=ref(d.get('_id'))
            if oid in index:errs.append(f'{name}: duplicate _id {oid}')
            index[oid]=d
        indexed[name]=index
    get=lambda col,id:indexed.get(col,{}).get(ref(id))
    fids=set(indexed.get('facilities',{}))
    for col,owner in DB_OWNER.items():
        for d in data.get(owner,{}).get(col,[]):
            if 'facilityId' in d:check(ref(d['facilityId']) in fids,f'{col}: unknown facilityId')
    for d in data.get('S1',{}).get('patients',[]):
        check(d.get('status')=='ACTIVE', 'S1 demo patient must be ACTIVE')
    for d in data.get('S2',{}).get('doctor_schedules',[]):
        staff=get('staff',d['practitionerId'])
        check(staff is not None and staff['jobType']=='DOCTOR','schedule practitioner missing/not DOCTOR')
        if staff:check(ref(d['specialtyId']) in [ref(x) for x in staff['specialtyIds']], 'schedule specialty not assigned to doctor')
    for slot in data.get('S2',{}).get('appointment_slots',[]):
        sch=get('doctor_schedules',slot['scheduleId'])
        check(sch is not None,'slot has unknown schedule')
        if sch:
            check(ref(sch['practitionerId'])==ref(slot['practitionerId']),'slot practitioner != schedule')
            check(ref(sch['roomId'])==ref(slot['roomId']),'slot room != schedule')
        check(0<=slot['reservedCount']<=slot['capacity'],'slot reservedCount outside capacity')
        check(instant(slot['startAt'])<instant(slot['endAt']),'slot startAt must precede endAt')
    all_apps=data.get('S2',{}).get('appointments',[])
    for ap in all_apps:
        slot=get('appointment_slots',ap['slotId'])
        check(slot is not None,'appointment references missing slot')
        check(get('patients',ap['patientId']) is not None,'appointment references missing patient')
        if slot:
            for field in ['startAt','endAt']:
                check(ap[field]==slot[field],f'appointment {field} differs from slot')
            for field in ['practitionerId','specialtyId']:
                check(ref(ap[field])==ref(slot[field]),f'appointment {field} differs from slot')
        if ap['status']=='CANCELLED':check(bool(ap.get('cancelReason') and ap.get('cancelledAt')),'cancelled appointment missing reason/date')
        if ap['status']=='COMPLETED':check('checkedInAt' in ap,'completed appointment missing checkedInAt')
    entries_by_visit={}
    for q in data.get('S2',{}).get('queue_entries',[]):
        check(get('visits',q['visitId']) is not None,'queue entry missing visit')
        check(q['status']=='DONE' and not q['active'],'demo queue entry should end DONE inactive')
        check(instant(q['checkedInAt'])<=instant(q['calledAt'])<=instant(q['inServiceAt'])<=instant(q['completedAt']),
              'queue timestamps not chronological')
        entries_by_visit[ref(q['visitId'])]=q
    for visit in data.get('S2',{}).get('visits',[]):
        ap=get('appointments',visit['appointmentId'])
        check(ap is not None and ap['status']=='COMPLETED', 'visit missing COMPLETED appointment')
        if ap:check(ref(ap['patientId'])==ref(visit['patientId']),'visit patient != appointment patient')
        check(ref(visit['_id']) in entries_by_visit,'visit missing queue entry')
        check(ref(visit['assignment']['doctorId']) in indexed.get('staff',{}),'visit doctor not in demo S1')
        check(instant(visit['clinicallyCompletedAt'])>=instant(visit['reception']['checkedInAt']),
              'visit completed before checkin')
    for ev in data.get('S2',{}).get('queue_events',[]):
        check(get('queue_entries',ev['queueEntryId']) is not None,'queue event missing entry')
    for order in data.get('S4',{}).get('diagnostic_orders',[]):
        visit=get('visits',order['visitId'])
        check(visit is not None and ref(visit['patientId'])==ref(order['patientId']), 'diagnostic order visit/patient mismatch')
        check(ref(order['requestedBy']) in indexed.get('staff',{}),'diagnostic order doctor missing')
        check(bool(order['items']) and len({i['itemId'] for i in order['items']})==len(order['items']),
              'diagnostic order invalid items')
        for i in order['items']:
            svc=get('service_catalogs',i['serviceId'])
            check(svc is not None and svc['serviceType'] in ('LAB','IMAGING','PROCEDURE'),'diagnostic order invalid serviceType')
    task_keys=set()
    for task in data.get('S4',{}).get('diagnostic_tasks',[]):
        order=get('diagnostic_orders',task['orderId'])
        check(order is not None,'diagnostic task references nonexistent order')
        if order:
            check(ref(task['visitId'])==ref(order['visitId']),'task visit mismatches order')
            check(task['orderItemId'] in {i['itemId'] for i in order['items']},'task itemId absent from order')
        key=(ref(task['orderId']),task['orderItemId'])
        check(key not in task_keys, 'duplicate task for order/item')
        task_keys.add(key)
        check(instant(task['acceptedAt'])<=instant(task['performedAt']),'task performed before accepted')
    for result in data.get('S4',{}).get('diagnostic_results',[]):
        task=get('diagnostic_tasks',result['taskId'])
        vers=get('result_versions',result['latestVersionId'])
        check(task is not None,'result task missing')
        check(vers is not None,'result version missing')
        if task:check(instant(result['releasedAt'])>=instant(task['performedAt']),'result released before task performed')
        if vers:check(ref(vers['resultId'])==ref(result['_id']),'result version references wrong result')
    return errs
