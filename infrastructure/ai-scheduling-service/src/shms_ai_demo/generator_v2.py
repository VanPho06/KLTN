"""Generate SYNTHETIC Extended JSON documents, matching a selected SHMS v2.0 schema subset.

No MongoDB connection here. Nothing is written to a SHMS database.
Numbers, demand patterns and outcomes are synthetic assumptions, not hospital evidence.
"""
from __future__ import annotations

import hashlib
import random
from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

TZ = ZoneInfo('Asia/Ho_Chi_Minh')
UTC = timezone.utc
SEED = 20261020
DEMO_DATABASES = {
    'S1': 'shms_ai_demo_v2_identity_patient',
    'S2': 'shms_ai_demo_v2_access',
    'S4': 'shms_ai_demo_v2_diagnostics',
}


def oid(*pieces: object) -> dict:
    raw = '|'.join(str(p) for p in pieces)
    return {'$oid': hashlib.sha256(f'{SEED}|{raw}'.encode()).hexdigest()[:24]}


def iso_time(local_date: date, hh: int, mm: int = 0) -> datetime:
    return datetime.combine(local_date, time(hh, mm), tzinfo=TZ).astimezone(UTC)


def dt(value: datetime) -> dict:
    if value.tzinfo is None:
        raise ValueError('UTC timezone required')
    return {'$date': value.astimezone(UTC).isoformat(timespec='milliseconds').replace('+00:00', 'Z')}


def common(key: str, created: datetime, facility_id: dict | None = None, updated: datetime | None = None) -> dict:
    doc = {'_id': oid(key), 'createdAt': dt(created), 'updatedAt': dt(updated or created), 'version': 0}
    if facility_id is not None:
        doc['facilityId'] = facility_id
    return doc


def generate() -> dict[str, dict[str, list[dict]]]:
    rng = random.Random(SEED)
    data: dict[str, dict[str, list[dict]]] = {key: defaultdict(list) for key in DEMO_DATABASES}
    baseline = iso_time(date(2026, 5, 1), 8)
    f = oid('facility', 1)
    data['S2']['facilities'].append({**common('facility-doc', baseline), '_id':f, 'facilityCode': 'DEMO_HCM',
        'name': '[DEMO] Phòng khám ngoại trú', 'address': {'line': 'Địa chỉ mô phỏng', 'ward': 'Demo',
        'district': 'Demo', 'province': 'Ho Chi Minh', 'countryCode': 'VN'},
        'timezone': 'Asia/Ho_Chi_Minh', 'status': 'ACTIVE'})

    dep = {x:oid('dep',x) for x in ['GENERAL', 'ENT', 'LAB', 'PROCEDURE']}
    for code, name in [('GENERAL','Khám tổng quát'), ('ENT','Tai mũi họng'),
                       ('LAB','Xét nghiệm'), ('PROCEDURE','Thủ thuật')]:
        data['S2']['departments'].append({**common(f'dep-{code}', baseline, f), '_id':dep[code], 'departmentCode':f'DEMO_{code}',
                                          'name':f'[DEMO] {name}', 'status':'ACTIVE'})
    special = {x:oid('spec',x) for x in ['GENERAL','ENT']}
    for code, name in [('GENERAL','Tổng quát'),('ENT','Tai mũi họng')]:
        data['S2']['specialties'].append({**common(f'spec-{code}',baseline,f), '_id':special[code],
            'specialtyCode':f'DEMO_{code}', 'name':f'[DEMO] {name}', 'departmentId':dep[code], 'status':'ACTIVE'})
    rooms = {x:oid('room',x) for x in ['G1','G2','ENT1','LAB1','PROC1']}
    room_cfg = [('G1','GENERAL','CONSULTATION'),('G2','GENERAL','CONSULTATION'),
                ('ENT1','ENT','CONSULTATION'),('LAB1','LAB','LAB'),('PROC1','PROCEDURE','PROCEDURE')]
    for code, area, rtype in room_cfg:
        data['S2']['rooms'].append({**common(f'room-{code}',baseline,f), '_id':rooms[code],
            'roomCode':f'DEMO_{code}', 'name':f'[DEMO] Phòng {code}',
            'departmentId':dep[area], 'roomType':rtype, 'status':'ACTIVE'})

    srv = {x:oid('srv',x) for x in ['GENERAL_EXAM','ENT_EXAM','BLOOD_TEST','ENDOSCOPY']}
    srv_cfg = [('GENERAL_EXAM','Khám tổng quát','EXAM','GENERAL',20),
               ('ENT_EXAM','Khám tai mũi họng','EXAM','ENT',20),
               ('BLOOD_TEST','Xét nghiệm máu','LAB','LAB',10),
               ('ENDOSCOPY','Nội soi (mô phỏng)','PROCEDURE','PROCEDURE',25)]
    for code,name,typ,area,duration in srv_cfg:
        value = {**common(f'srv-{code}',baseline,f), '_id':srv[code], 'serviceCode':f'DEMO_{code}',
                 'name':f'[DEMO] {name}', 'serviceType':typ, 'departmentId':dep[area],
                 'durationMinutes':duration, 'requiresRoom':True, 'status':'ACTIVE'}
        if typ=='EXAM':value['specialtyId']=special[area]
        data['S2']['service_catalogs'].append(value)

    doctors = [('G1','GENERAL'),('G2','GENERAL'),('ENT1','ENT')]
    doctor_ids = {x:oid('staff',x) for x,_ in doctors}
    actor_ids = {'RECEPTION':oid('staff','RECEPTION'),'LAB':oid('staff','LAB'),
                 'PROCEDURE':oid('staff','PROCEDURE')}
    for code, area in doctors:
        data['S1']['staff'].append({**common(f'staff-{code}',baseline,f), '_id':doctor_ids[code], 'staffCode':f'DEMO_DOC_{code}',
            'fullName':f'Bác sĩ mô phỏng {code}', 'normalizedName':f'bac si mo phong {code.lower()}',
            'jobType':'DOCTOR','departmentId':dep[area],'specialtyIds':[special[area]],'status':'ACTIVE'})
    for code, job, area in [('RECEPTION','RECEPTIONIST','GENERAL'),
                            ('LAB','TECHNICIAN','LAB'),('PROCEDURE','TECHNICIAN','PROCEDURE')]:
        data['S1']['staff'].append({**common(f'staff-{code}',baseline,f), '_id':actor_ids[code], 'staffCode':f'DEMO_{code}',
            'fullName':f'Nhân viên mô phỏng {code}', 'normalizedName':f'nhan vien mo phong {code.lower()}',
            'jobType':job,'departmentId':dep[area], 'specialtyIds':[], 'status':'ACTIVE'})
    patient_ids=[]
    for j in range(1,401):
        p=oid('patient',j)
        patient_ids.append(p)
        birth=iso_time(date(1975+(j%30),1+(j%12),1+(j%25)),0)
        data['S1']['patients'].append({**common(f'patient-{j}',baseline,f), '_id':p,
            'patientCode':f'DEMO_BN{j:04}', 'fullName':f'Người bệnh mô phỏng {j:03}',
            'normalizedName':f'nguoi benh mo phong {j:03}', 'dateOfBirth':dt(birth),
            'sex':['MALE','FEMALE','UNKNOWN'][j%3],'contacts':[], 'status':'ACTIVE'})

    first_day=date(2026,6,1)
    work_days=[first_day+timedelta(days=i) for i in range(175) if (first_day+timedelta(days=i)).weekday()<5]
    history_cutoff=date(2026,10,18)
    schedule_ids={}
    for code, area in doctors:
        schedule_ids[code]=oid('schedule',code)
        starts=iso_time(first_day,0)
        ends=iso_time(work_days[-1],23)
        sch={**common(f'schedule-{code}',baseline,f),
            'practitionerId':doctor_ids[code],'specialtyId':special[area],
            'roomId':rooms[code], 'validFrom':dt(starts),'validTo':dt(ends),
            'weeklyWindows':[{'dayOfWeek':j,'startMinute':480,'endMinute':840,'mode':'IN_PERSON'}
                             for j in range(1,6)],
            'exceptions':[], 'slotDurationMinutes':30,'capacityPerSlot':1,'status':'PUBLISHED'}
        sch['_id']=schedule_ids[code]
        data['S2']['doctor_schedules'].append(sch)

    order_number=0
    appt_number=0
    visit_number=0
    doctor_next_free={}
    # Latent patient propensity affects outcomes; NOT saved in any SHMS collection.
    patient_propensities={p['$oid']:rng.betavariate(1.8,12) for p in patient_ids}
    ticket_counts=defaultdict(int)
    patient_days_booked=set()
    for day in work_days:
        is_future=day>history_cutoff
        for code, area in doctors:
            for k in range(12):
                start=iso_time(day,8)+timedelta(minutes=30*k)
                end=start+timedelta(minutes=30)
                slot_key=f'{day.isoformat()}-{code}-{k}'
                slot_id=oid('slot',slot_key)
                # Synthetic daily/hour demand. IMPORTANT: not a factual hospital pattern.
                peak = k in (2,3,4,5,6)
                demand_p = (0.94 if peak else 0.70) + (0.03 if day.weekday()==0 else 0)
                booked = rng.random() < min(0.98,demand_p)
                slot_status='FULL' if booked and is_future else ('OPEN' if is_future else 'CLOSED')
                data['S2']['appointment_slots'].append({**common(f'slot-{slot_key}',baseline,f),
                    '_id':slot_id,'scheduleId':schedule_ids[code],
                    'practitionerId':doctor_ids[code], 'specialtyId':special[area],
                    'roomId':rooms[code], 'mode':'IN_PERSON','startAt':dt(start),'endAt':dt(end),
                    'capacity':1,'reservedCount':1 if (is_future and booked) else 0,
                    'status':slot_status})
                if not booked:
                    continue
                appt_number+=1
                candidates=[person for person in patient_ids if (day,person['$oid']) not in patient_days_booked]
                if not candidates:
                    raise RuntimeError('Not enough unique patients for appointment volume')
                p=rng.choice(candidates)
                patient_days_booked.add((day,p['$oid']))
                lead_days=rng.randint(1,12)
                created=start-timedelta(days=lead_days,minutes=rng.randint(30,180))
                source=rng.choice(['PATIENT_PORTAL','RECEPTIONIST','TELEPHONE'])
                lead_factor=min(0.10, 0.006 * max(0,lead_days-2))
                source_factor=0.045 if source=='TELEPHONE' else (-0.025 if source=='RECEPTIONIST' else 0.0)
                afternoon_factor=0.035 if k>=7 else 0.0
                # Outcome is probabilistic and depends on pre-appointment factors.
                prob_noshow=min(0.53,max(0.025,
                    patient_propensities[p['$oid']]+lead_factor+source_factor+afternoon_factor))
                if is_future:
                    status='CONFIRMED'
                elif rng.random()<0.035:
                    status='CANCELLED'
                else:
                    status='NO_SHOW' if rng.random()<prob_noshow else 'COMPLETED'
                aid=oid('appt',slot_key)
                app={**common(f'appt-{slot_key}',created,f), '_id':aid,
                    'appointmentCode':f'DEMO_AP{appt_number:05}', 'patientId':p,
                    'slotId':slot_id,'practitionerId':doctor_ids[code], 'specialtyId':special[area],
                    'serviceId':srv['ENT_EXAM' if area=='ENT' else 'GENERAL_EXAM'],
                    'startAt':dt(start),'endAt':dt(end),'mode':'IN_PERSON','status':status,
                    'source':source}
                if status=='CANCELLED':
                    cancelled=max(created+timedelta(minutes=2),start-timedelta(hours=rng.randint(1,10)))
                    app.update({'cancelledAt':dt(cancelled),'cancelReason':'Lịch mô phỏng bị hủy',
                                'updatedAt':dt(cancelled)})
                if status=='NO_SHOW': app['updatedAt']=dt(end+timedelta(minutes=10))
                if status=='COMPLETED':
                    visit_number+=1
                    checkin=start-timedelta(minutes=rng.randint(5,45))
                    # Per-doctor serial resource calendar models contention and overruns.
                    available=doctor_next_free.get((day,code),start)
                    in_service=max(start+timedelta(minutes=rng.randint(0,7)),
                                   available+timedelta(minutes=1),checkin)
                    called=max(checkin,in_service-timedelta(minutes=1))
                    duration=rng.randint(14,33) + (rng.randint(6,22) if rng.random()<0.17 else 0)
                    finished=in_service+timedelta(minutes=duration)
                    doctor_next_free[(day,code)]=finished
                    visit_id=oid('visit',slot_key)
                    qe_id=oid('queue',slot_key)
                    queue_id=f'DEMO_{code}'
                    ticket_counts[(day,queue_id)]+=1
                    ticket=ticket_counts[(day,queue_id)]
                    data['S2']['queue_entries'].append({**common(f'queue-{slot_key}',checkin,f,finished),
                        '_id':qe_id,'visitId':visit_id,'queueId':queue_id,
                        'serviceDate':day.isoformat(), 'ticketNumber':ticket,
                        'displayCode':f'{code}-{ticket:03}', 'priorityClass':'NORMAL',
                        'status':'DONE','checkedInAt':dt(checkin),'calledAt':dt(called),
                        'inServiceAt':dt(in_service),'completedAt':dt(finished),'active':False})
                    for ev, at in [('ENQUEUED',checkin),('CALLED',called),
                                   ('SERVICE_STARTED',in_service),('COMPLETED',finished)]:
                        data['S2']['queue_events'].append({'_id':oid('queue-evt',slot_key,ev),
                            'facilityId':f,'createdAt':dt(at),'queueEntryId':qe_id,
                            'eventType':ev,'actorId':actor_ids['RECEPTION'] if ev=='ENQUEUED' else doctor_ids[code],
                            'occurredAt':dt(at)})
                    visit_closed=finished
                    # An order is created only AFTER examination by the designated clinician.
                    if area=='GENERAL' and rng.random()<0.56:
                        kinds=['BLOOD_TEST']
                        if rng.random()<0.36:kinds.append('ENDOSCOPY')
                        order_number+=1
                        order_id=oid('order',slot_key)
                        requested_at=finished+timedelta(minutes=2)
                        items=[]
                        for j, kind in enumerate(kinds,1):
                            item_id=f'ITEM{j:02}'
                            items.append({'itemId':item_id,'serviceId':srv[kind],
                                          'serviceCodeSnapshot':f'DEMO_{kind}',
                                          'nameSnapshot':'[DEMO] '+('Xét nghiệm máu' if kind=='BLOOD_TEST' else 'Nội soi'),
                                          'priority':'ROUTINE','instructions':'Dữ liệu giả lập; không phải chỉ định y tế',
                                          'status':'COMPLETED'})
                            task_id=oid('task',slot_key,kind)
                            task_created=requested_at+timedelta(minutes=1)
                            accepted=task_created+timedelta(minutes=rng.randint(4,12))
                            performed=accepted+timedelta(minutes=rng.randint(12,34))
                            release_base=(32 if kind=='BLOOD_TEST' else 20)
                            released=performed+timedelta(minutes=release_base+rng.randint(0,55))
                            version_id=oid('result-version',slot_key,kind)
                            result_id=oid('result',slot_key,kind)
                            tech=actor_ids['LAB' if kind=='BLOOD_TEST' else 'PROCEDURE']
                            data['S4']['diagnostic_tasks'].append({**common(f'task-{slot_key}-{kind}',task_created,f,released),
                                '_id':task_id, 'orderId':order_id,'orderItemId':item_id,
                                'visitId':visit_id,'patientId':p,
                                'departmentId':dep['LAB' if kind=='BLOOD_TEST' else 'PROCEDURE'],
                                'assignedTo':tech,'status':'RELEASED',
                                'acceptedAt':dt(accepted),'performedAt':dt(performed)})
                            data['S4']['diagnostic_results'].append({**common(f'result-{slot_key}-{kind}',performed,f,released),
                                '_id':result_id,'taskId':task_id,'orderId':order_id,'orderItemId':item_id,
                                'visitId':visit_id,'patientId':p,'status':'RELEASED',
                                'latestVersionId':version_id,'releasedAt':dt(released),
                                'releasedBy':tech,'criticalFlag':False})
                            finalized=released-timedelta(minutes=2)
                            report_content={'demoOnly':True, 'description':'Không chứa kết quả xét nghiệm y khoa thực tế'}
                            data['S4']['result_versions'].append({'_id':version_id,'facilityId':f,
                                'createdAt':dt(finalized),'resultId':result_id,'versionNumber':1,
                                'resultType':'LAB' if kind=='BLOOD_TEST' else 'PROCEDURE',
                                'content':report_content,'resultItems':[],'attachmentIds':[],
                                'finalizedBy':tech,'finalizedAt':dt(finalized),
                                'releasedBy':tech,'releasedAt':dt(released),
                                'contentHash':hashlib.sha256(f'demo|{slot_key}|{kind}'.encode()).hexdigest()})
                            visit_closed=max(visit_closed,released+timedelta(minutes=5))
                        data['S4']['diagnostic_orders'].append({**common(f'order-{slot_key}',requested_at,f,visit_closed),
                            '_id':order_id,'orderCode':f'DEMO_ORD{order_number:05}',
                            'visitId':visit_id,'patientId':p,'requestedBy':doctor_ids[code],
                            'items':items,'status':'COMPLETED','submittedAt':dt(requested_at)})
                    data['S2']['visits'].append({**common(f'visit-{slot_key}',checkin,f,visit_closed),
                        '_id':visit_id,'visitCode':f'DEMO_VIS{visit_number:05}',
                        'patientId':p,'appointmentId':aid,'mode':'IN_PERSON',
                        'reception':{'checkedInAt':dt(checkin),'checkedInBy':actor_ids['RECEPTION'],
                                     'source':'APPOINTMENT'},
                        'assignment':{'doctorId':doctor_ids[code], 'specialtyId':special[area],
                                      'departmentId':dep[area], 'roomId':rooms[code]},
                        'status':'CLINICALLY_COMPLETED','clinicallyCompletedAt':dt(visit_closed)})
                    app['checkedInAt']=dt(checkin)
                    app['updatedAt']=dt(visit_closed)
                data['S2']['appointments'].append(app)
    return {db:dict(coll) for db,coll in data.items()}


def counts(data=None):
    data=generate() if data is None else data
    return {DEMO_DATABASES[svc]:{c:len(items) for c,items in sorted(coll.items())}
            for svc,coll in data.items()}
