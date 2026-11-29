import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID, randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
const arg = k => {const i=process.argv.indexOf(k);return i<0?undefined:process.argv[i+1];};
const root=arg('--root'), port=arg('--port'), replica=arg('--replica'), report=arg('--report');
if (!root || !report || !/^\d{1,5}$/.test(port??'') || +port<1 || +port>65535 || !/^test_[a-f0-9]{32}$/.test(replica??'')) throw Error('Use run-all.ps1 only');
const service=join(root,'services','access-service');
const req=createRequire(join(service,'package.json'));
const load=async (path, name)=>{const mod=await import(pathToFileURL(join(service,'dist',path+'.js')).href); if(!(name in mod)) throw Error(`Missing export ${name} in ${path}`); return mod[name];};
const results=[], servers=[]; let mongoose,db,stage='imports';
const tests=[]; const test=(id,name,deps,fn)=>tests.push({id,name,deps,fn});
const check=(cond,msg='ASSERTION_FAILED')=>assert.ok(cond,msg);
const eq=(a,b,msg='VALUE_MISMATCH')=>assert.deepEqual(a,b,msg);
const O=()=>new mongoose.Types.ObjectId(); const oid=x=>new mongoose.Types.ObjectId(x); const id=()=>O().toHexString();
const key=()=>randomUUID(); const secret=randomBytes(32).toString('hex'); const internalKey=randomBytes(32).toString('hex');
const C='/access/catalog', S='/access/scheduling', R='/access/reception', Q='/access/queue', P='/access/patient';
const token='staff.test.token', other='other.test.token', denied='deny.test.token', doctorToken='doctor.test.token', nurseToken='nurse.test.token', wrongDoctor='wrong.doctor.token', patientToken='patient.test.token', otherPatient='other.patient.token', bad='bad.test.token';
let base, f, f2, fInactive, actor, otherActor, doctor, nurse, people, dept, dept2, specialty, room, extraRoom, serviceItem, schedule, range, slots, day, checkClock, a, a2, moved, visit, entry, queueKey, slotKey, bookKey, moveKey, ciKey, queue2, visit2;
let failIam=false, malformedIam=false, doctorUnavailable=false;
const csv=v=>'"'+String(v??'').replaceAll('"','""')+'"';
function diag(e){return String(e?.message??e?.name??'Unknown').replace(/[\r\n]+/g,' ').slice(0,300);}
async function listen(app){const server=await new Promise((res,rej)=>{const s=app.listen(0,'127.0.0.1',()=>res(s));s.once('error',rej);});servers.push(server);return `http://127.0.0.1:${server.address().port}`;}
async function http(method,path,body,opts={}){const h={};const t=opts.token===undefined?token:opts.token;if(t)h.Authorization=`Bearer ${t}`;if(body!==undefined)h['Content-Type']='application/json';if(opts.key)h['Idempotency-Key']=opts.key;if(opts.internal)h['X-SHMS-Service-Key']=opts.internal;const resp=await fetch(base+path,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(20000)});let data;try{data=await resp.json();}catch{data={};}return {status:resp.status,body:data};}
function expect(r,status,code){eq(r.status,status,`EXPECTED_HTTP_${status}_GOT_${r.status}_${r.body?.error?.code??'NO_CODE'}`);if(code)eq(r.body?.error?.code,code,`EXPECTED_${code}_GOT_${r.body?.error?.code}`);return r.body;}
const get=async(p,s=200,c,o)=>expect(await http('GET',p,undefined,o),s,c);
const post=async(p,b,s=200,c,o)=>expect(await http('POST',p,b,o),s,c);
const patch=async(p,b,s=200,c,o)=>expect(await http('PATCH',p,b,o),s,c);
const row=(collection,x)=>db.collection(collection).findOne({_id:oid(x)});
const count=(collection,filter={})=>db.collection(collection).countDocuments(filter);
const query=()=>`fromDate=${day}&toDate=${day}`;
const body=(p,sl)=>({patientId:p.patientId,slotId:sl.id,serviceId:serviceItem.id,reason:'Integration fixture'});
const book=async(p,sl,k=key())=>(await post(S+'/appointments',body(p,sl),201,undefined,{key:k})).data;
const ci=async(ap,k=key())=>(await post(R+`/appointments/${ap.appointmentId}/check-in`,{expectedVersion:0},201,undefined,{key:k})).data;
const qact=async(path,b,k=key(),t=token)=>(await post(Q+path,b,200,undefined,{key:k,token:t})).data;
function define(){
 test('HLT-001','Liveness',[],async()=>{eq((await get('/health')).service,'access');});
 test('HLT-002','Readiness with isolated replica set',[],async()=>{eq((await get('/health/ready')).status,'ready');});
 test('HLT-003','Unknown route',[],async()=>{await get('/not-a-route',404,'NOT_FOUND');});
 test('IAM-001','Missing bearer denied',[],async()=>{await get(C+'/facility',401,'AUTHENTICATION_REQUIRED',{token:null});});
 test('IAM-002','Invalid bearer rejected by IAM adapter',[],async()=>{await get(C+'/facility',401,'INVALID_ACCESS_TOKEN',{token:bad});});
 test('IAM-003','Missing permission rejected',[],async()=>{await get(C+'/facility',403,'FORBIDDEN',{token:denied});});
 test('IAM-004','IAM unavailable fails closed',[],async()=>{failIam=true;try{await get(C+'/facility',503,'IAM_UNAVAILABLE');}finally{failIam=false;}});
 test('IAM-005','Malformed IAM decision fails closed',[],async()=>{malformedIam=true;try{await get(C+'/facility',503,'IAM_UNAVAILABLE');}finally{malformedIam=false;}});
 test('FAC-001','Facility comes from authenticated scope',[],async()=>{eq((await get(C+'/facility')).data.id,f);eq((await get(C+'/facility',200,undefined,{token:other})).data.id,f2);});
 test('FAC-002','Reject caller-supplied facility query',[],async()=>{await get(C+`/facility?facilityId=${f2}`,400,'INVALID_QUERY');});
 test('FAC-003','Update facility and increment version',[],async()=>{const r=await patch(C+'/facility',{expectedVersion:0,name:'Fixture Clinic Updated'});eq(r.data.version,1);eq((await row('facilities',f)).name,'Fixture Clinic Updated');});
 test('FAC-004','Reject stale facility version',['FAC-003'],async()=>{await patch(C+'/facility',{expectedVersion:0,name:'Stale'},409,'VERSION_CONFLICT');});
 test('CAT-001','Create department persists and audits',[],async()=>{const before=await count('audit_events');dept=(await post(C+'/departments',{departmentCode:' dept-a ',name:'Department A'},201)).data;eq(dept.departmentCode,'DEPT-A');eq(dept.version,0);eq((await row('departments',dept.id)).facilityId.toHexString(),f);eq(await count('audit_events'),before+1);});
 test('CAT-002','Duplicate department code rejected',['CAT-001'],async()=>{await post(C+'/departments',{departmentCode:'DEPT-A',name:'Duplicate'},409,'CATALOG_CODE_CONFLICT');eq(await count('departments',{facilityId:oid(f),departmentCode:'DEPT-A'}),1);});
 test('CAT-003','Same code in another facility allowed',[],async()=>{dept2=(await post(C+'/departments',{departmentCode:'DEPT-A',name:'Other department'},201,undefined,{token:other})).data;});
 test('CAT-004','Reject cross-facility department detail',['CAT-003'],async()=>{await get(C+`/departments/${dept2.id}`,404,'CATALOG_NOT_FOUND');});
 test('CAT-005','List isolation and pagination',['CAT-001','CAT-003'],async()=>{const r=await get(C+'/departments?limit=1');eq(r.data.length,1);eq(r.data[0].id,dept.id);eq(r.pagination.limit,1);});
 test('CAT-006','Reject invalid or repeated query',[],async()=>{await get(C+'/departments?page=0',400,'INVALID_QUERY');await get(C+'/departments?page=1&page=2',400,'INVALID_QUERY');});
 test('CAT-007','Reject client facilityId on create',[],async()=>{await post(C+'/departments',{departmentCode:'X',name:'X',facilityId:f2},400,'INVALID_INPUT');});
 test('CAT-008','Update department',['CAT-001'],async()=>{dept=(await patch(C+`/departments/${dept.id}`,{expectedVersion:dept.version,name:'Department Updated'})).data;eq(dept.version,1);});
 test('CAT-009','Create specialty with active department',['CAT-001'],async()=>{specialty=(await post(C+'/specialties',{specialtyCode:'SP-A',name:'Specialty A',departmentId:dept.id},201)).data;eq(specialty.departmentId,dept.id);doctor.departmentId=dept.id;doctor.specialtyIds=[specialty.id];});
 test('CAT-010','Reject foreign department reference',['CAT-003'],async()=>{await post(C+'/specialties',{specialtyCode:'SP-FOREIGN',name:'Foreign',departmentId:dept2.id},422,'INVALID_REFERENCE');});
 test('CAT-011','Create consultation room',['CAT-001'],async()=>{room=(await post(C+'/rooms',{roomCode:'ROOM-A',name:'Room A',departmentId:dept.id,roomType:'CONSULTATION'},201)).data;eq(room.roomType,'CONSULTATION');});
 test('CAT-012','Reject unsupported room type',['CAT-001'],async()=>{await post(C+'/rooms',{roomCode:'BAD',name:'Invalid',departmentId:dept.id,roomType:'FAKE'},400,'INVALID_INPUT');});
 test('CAT-013','Prevent deactivation of referenced department',['CAT-009'],async()=>{await patch(C+`/departments/${dept.id}/status`,{expectedVersion:dept.version,status:'INACTIVE',reason:'Fixture'},409,'CATALOG_IN_USE');});
 test('CAT-014','Room maintenance and restoration',[],async()=>{extraRoom=(await post(C+'/rooms',{roomCode:'ROOM-B',name:'Room B',roomType:'CONSULTATION'},201)).data;extraRoom=(await patch(C+`/rooms/${extraRoom.id}/status`,{expectedVersion:extraRoom.version,status:'MAINTENANCE',reason:'Fixture'})).data;eq(extraRoom.status,'MAINTENANCE');extraRoom=(await patch(C+`/rooms/${extraRoom.id}/status`,{expectedVersion:extraRoom.version,status:'ACTIVE',reason:'Fixture'})).data;eq(extraRoom.status,'ACTIVE');});
 test('CAT-015','Reject stale catalog version',['CAT-008'],async()=>{await patch(C+`/departments/${dept.id}`,{expectedVersion:0,name:'Stale'},409,'VERSION_CONFLICT');});
 test('SVC-001','Create EXAM service',['CAT-009'],async()=>{serviceItem=(await post(C+'/services',{serviceCode:'EXAM-A',name:'Consultation',serviceType:'EXAM',departmentId:dept.id,specialtyId:specialty.id,durationMinutes:30,requiresRoom:true},201)).data;eq(serviceItem.status,'ACTIVE');eq((await row('service_catalogs',serviceItem.id)).specialtyId.toHexString(),specialty.id);});
 test('SVC-002','EXAM must have specialty',[],async()=>{await post(C+'/services',{serviceCode:'BAD-EXAM',name:'Bad',serviceType:'EXAM'},400,'INVALID_INPUT');});
 test('SVC-003','TELECONSULT cannot require room',['CAT-009'],async()=>{await post(C+'/services',{serviceCode:'BAD-TELE',name:'Bad',serviceType:'TELECONSULT',specialtyId:specialty.id,requiresRoom:true},400,'INVALID_INPUT');});
 test('SVC-004','Filter and read service',['SVC-001'],async()=>{const r=await get(C+`/services?serviceType=EXAM&specialtyId=${specialty.id}`);check(r.data.some(x=>x.id===serviceItem.id));eq((await get(C+`/services/${serviceItem.id}`)).data.id,serviceItem.id);});
 test('SVC-005','Duplicate service code',['SVC-001'],async()=>{await post(C+'/services',{serviceCode:'EXAM-A',name:'Duplicate',serviceType:'EXAM',departmentId:dept.id,specialtyId:specialty.id},409,'CATALOG_CODE_CONFLICT');});
 test('SVC-006','Update version and reject stale',['SVC-001'],async()=>{serviceItem=(await patch(C+`/services/${serviceItem.id}`,{expectedVersion:serviceItem.version,name:'Consultation Updated'})).data;eq(serviceItem.version,1);await patch(C+`/services/${serviceItem.id}`,{expectedVersion:0,name:'Stale'},409,'VERSION_CONFLICT');});
 const conf=()=>({practitionerId:doctor.practitionerId,specialtyId:specialty.id,roomId:room.id,validFromDate:day,validToDate:day,weeklyWindows:[{dayOfWeek:new Date(day+'T00:00:00Z').getUTCDay()||7,startMinute:480,endMinute:840,mode:'IN_PERSON'}],exceptions:[],slotDurationMinutes:30,capacityPerSlot:1});
 test('SCH-001','Practitioner directory via real IAM HTTP adapter',['CAT-009'],async()=>{const r=await get(S+`/practitioners?specialtyId=${specialty.id}`);check(r.data.some(x=>x.practitionerId===doctor.practitionerId));});
 test('SCH-002','Create DRAFT schedule',['CAT-009','CAT-011'],async()=>{schedule=(await post(S+'/schedules',conf(),201)).data;eq(schedule.status,'DRAFT');eq(schedule.version,0);});
 test('SCH-003','Reject overlapping weekly windows',['CAT-009','CAT-011'],async()=>{const c=conf();c.weeklyWindows.push({...c.weeklyWindows[0],startMinute:510});await post(S+'/schedules',c,400,'INVALID_SCHEDULE');});
 test('SCH-004','Reject in-person schedule without room',['CAT-009','CAT-011'],async()=>{await post(S+'/schedules',{...conf(),roomId:null},400,'INVALID_SCHEDULE');});
 test('SCH-005','Reject ineligible practitioner',['CAT-009','CAT-011'],async()=>{doctorUnavailable=true;try{await post(S+'/schedules',conf(),422,'INVALID_REFERENCE');}finally{doctorUnavailable=false;}});
 test('SCH-006','Preview schedule without writing slots',['SCH-002'],async()=>{const before=await count('appointment_slots');const r=await get(S+`/schedules/${schedule.id}/preview?${query()}`);eq(r.data.bookable,false);eq(r.data.intervals.length,1);eq(await count('appointment_slots'),before);});
 test('SCH-007','Draft cannot generate slot preview',['SCH-002'],async()=>{await get(S+`/schedules/${schedule.id}/slot-preview?${query()}`,409,'INVALID_SCHEDULE_STATE');});
 test('SCH-008','Publish schedule',['SCH-002'],async()=>{schedule=(await post(S+`/schedules/${schedule.id}/publish`,{expectedVersion:schedule.version,reason:'Fixture'})).data;eq(schedule.status,'PUBLISHED');eq(schedule.version,1);});
 test('SCH-009','Reject overlapping published schedule',['SCH-008'],async()=>{const s=(await post(S+'/schedules',conf(),201)).data;await post(S+`/schedules/${s.id}/publish`,{expectedVersion:s.version,reason:'Overlap'},409,'SCHEDULE_CONFLICT');});
 test('SCH-010','Schedule detail scope isolation',['SCH-002'],async()=>{await get(S+`/schedules/${schedule.id}`,404,'SCHEDULE_NOT_FOUND',{token:other});});
 test('SLT-001','Slot preview yields 12 slots and no writes',['SCH-008'],async()=>{const before=await count('appointment_slots');const p=(await get(S+`/schedules/${schedule.id}/slot-preview?${query()}`)).data;eq(p.previewOnly,true);eq(p.slots.length,12);eq(await count('appointment_slots'),before);});
 test('SLT-002','Generate 12 slots with zero reservations',['SCH-008'],async()=>{slotKey=key();await post(S+`/schedules/${schedule.id}/slots/generate`,{...range,expectedScheduleVersion:schedule.version},200,undefined,{key:slotKey});slots=(await get(S+`/slots?${query()}&scheduleId=${schedule.id}&limit=50`)).data.sort((a,b)=>a.startAt.localeCompare(b.startAt));eq(slots.length,12);check(slots.every(x=>x.reservedCount===0&&x.status==='OPEN'));eq(await count('appointment_slots',{scheduleId:oid(schedule.id)}),12);});
 test('SLT-003','Generation replay does not duplicate slots',['SLT-002'],async()=>{const r=await post(S+`/schedules/${schedule.id}/slots/generate`,{...range,expectedScheduleVersion:schedule.version},200,undefined,{key:slotKey});eq(r.replayed,true);eq(await count('appointment_slots',{scheduleId:oid(schedule.id)}),12);});
 test('SLT-004','Idempotency key different payload rejected',['SLT-002'],async()=>{await post(S+`/schedules/${schedule.id}/slots/generate`,{...range,expectedScheduleVersion:schedule.version+1},409,'IDEMPOTENCY_CONFLICT',{key:slotKey});});
 test('SLT-005','Block and unblock free slot',['SLT-002'],async()=>{let s=(await post(S+`/slots/${slots[0].id}/block`,{expectedVersion:slots[0].version,reason:'Fixture'})).data;eq(s.status,'BLOCKED');s=(await post(S+`/slots/${s.id}/unblock`,{expectedVersion:s.version,reason:'Fixture'})).data;eq(s.status,'OPEN');slots[0]=s;});
 test('SLT-006','Close slot',['SLT-002'],async()=>{const s=(await post(S+`/slots/${slots[11].id}/close`,{expectedVersion:slots[11].version,reason:'Fixture'})).data;eq(s.status,'CLOSED');slots[11]=s;});
 test('SLT-007','Cannot read other facility slot',['SLT-002'],async()=>{await get(S+`/slots/${slots[0].id}`,404,'SLOT_NOT_FOUND',{token:other});});
 test('APT-001','Eligible patient via IAM adapter',[],async()=>{eq((await get(S+`/patients/${people[0].patientId}/booking-eligibility`)).data.patientId,people[0].patientId);});
 test('APT-002','Ineligible patient denied',[],async()=>{await get(S+`/patients/${id()}/booking-eligibility`,422,'PATIENT_NOT_ELIGIBLE');});
 test('APT-003','Book slot and persist reservation',['SLT-002','SVC-001'],async()=>{bookKey=key();a=await book(people[0],slots[1],bookKey);const r=await row('appointments',a.appointmentId);eq(r.status,'CONFIRMED');const sl=await row('appointment_slots',slots[1].id);eq(sl.reservedCount,1);eq(sl.status,'FULL');});
 test('APT-004','Booking replay same receipt',['APT-003'],async()=>{const r=await post(S+'/appointments',body(people[0],slots[1]),200,undefined,{key:bookKey});eq(r.replayed,true);eq(r.data.appointmentId,a.appointmentId);eq(await count('appointments',{slotId:oid(slots[1].id)}),1);});
 test('APT-005','Same booking key changed payload rejected',['APT-003'],async()=>{await post(S+'/appointments',body(people[0],slots[2]),409,'IDEMPOTENCY_CONFLICT',{key:bookKey});});
 test('APT-006','Full slot rejects second patient',['APT-003'],async()=>{await post(S+'/appointments',body(people[1],slots[1]),409,'SLOT_NOT_BOOKABLE',{key:key()});});
 test('APT-007','Closed slot not bookable',['SLT-006','SVC-001'],async()=>{await post(S+'/appointments',body(people[1],slots[11]),409,'SLOT_NOT_BOOKABLE',{key:key()});});
 test('APT-008','Booking requires idempotency key',['SLT-002','SVC-001'],async()=>{await post(S+'/appointments',body(people[1],slots[2]),400,'INVALID_INPUT');});
 test('APT-009','Read appointment and cross-facility denial',['APT-003'],async()=>{eq((await get(S+`/appointments/${a.appointmentId}`)).data.status,'CONFIRMED');await get(S+`/appointments/${a.appointmentId}`,404,'APPOINTMENT_NOT_FOUND',{token:other});});
 test('APT-010','Cancel returns capacity',['SLT-002','SVC-001'],async()=>{a2=await book(people[1],slots[2]);const r=await post(S+`/appointments/${a2.appointmentId}/cancel`,{expectedVersion:0,reason:'Fixture'});eq(r.data.status,'CANCELLED');eq((await row('appointment_slots',slots[2].id)).reservedCount,0);eq((await row('appointment_slots',slots[2].id)).status,'OPEN');});
 test('APT-011','Reject same-slot reschedule',['APT-003'],async()=>{await post(S+`/appointments/${a.appointmentId}/reschedule`,{expectedVersion:0,newSlotId:slots[1].id,reason:'Fixture'},409,'RESCHEDULE_SAME_SLOT',{key:key()});});
 test('APT-012','Reschedule creates linked appointment and moves capacity',['APT-003'],async()=>{moveKey=key();moved=(await post(S+`/appointments/${a.appointmentId}/reschedule`,{expectedVersion:0,newSlotId:slots[3].id,reason:'Fixture'},200,undefined,{key:moveKey})).data;const old=await row('appointments',a.appointmentId),next=await row('appointments',moved.newAppointmentId);eq(old.status,'RESCHEDULED');eq(next.status,'CONFIRMED');eq(old.rescheduledToId.toHexString(),moved.newAppointmentId);eq(next.rescheduledFromId.toHexString(),a.appointmentId);eq((await row('appointment_slots',slots[1].id)).reservedCount,0);eq((await row('appointment_slots',slots[3].id)).reservedCount,1);});
 test('APT-013','Reschedule replay',['APT-012'],async()=>{const r=await post(S+`/appointments/${a.appointmentId}/reschedule`,{expectedVersion:0,newSlotId:slots[3].id,reason:'Fixture'},200,undefined,{key:moveKey});eq(r.replayed,true);eq(r.data.newAppointmentId,moved.newAppointmentId);});
 test('CON-001','Concurrent booking of one-capacity slot',['SLT-002','SVC-001'],async()=>{const rr=await Promise.all([people[2],people[3]].map(p=>http('POST',S+'/appointments',body(p,slots[4]),{key:key()})));eq(rr.map(x=>x.status).sort(),[201,409]);eq(await count('appointments',{slotId:oid(slots[4].id),status:'CONFIRMED'}),1);eq((await row('appointment_slots',slots[4].id)).reservedCount,1);});
 test('CON-002','Concurrent booking with same key replays once',['SLT-002','SVC-001'],async()=>{const k=key();const rr=await Promise.all([1,2].map(()=>http('POST',S+'/appointments',body(people[4],slots[5]),{key:k})));eq(rr.map(x=>x.status).sort(),[200,201]);eq(rr[0].body.data.appointmentId,rr[1].body.data.appointmentId);eq(await count('appointments',{slotId:oid(slots[5].id)}),1);});
 test('REC-001','Check-in creates visit and queue atomically',['APT-012'],async()=>{ciKey=key();visit=await ci({appointmentId:moved.newAppointmentId},ciKey);eq(visit.appointmentStatusAtCheckIn,'CHECKED_IN');eq(visit.visitStatusAtCheckIn,'WAITING');entry=visit.queue.entryId;eq((await row('visits',visit.visitId)).status,'WAITING');eq((await row('queue_entries',entry)).status,'WAITING');eq(await count('visits',{appointmentId:oid(moved.newAppointmentId)}),1);});
 test('REC-002','Replay check-in without duplicate visit or queue',['REC-001'],async()=>{const r=await post(R+`/appointments/${moved.newAppointmentId}/check-in`,{expectedVersion:0},200,undefined,{key:ciKey});eq(r.replayed,true);eq(r.data.visitId,visit.visitId);eq(await count('queue_entries',{visitId:oid(visit.visitId)}),1);});
 test('REC-003','New key cannot repeat check-in',['REC-001'],async()=>{await post(R+`/appointments/${moved.newAppointmentId}/check-in`,{expectedVersion:0},409,'APPOINTMENT_ALREADY_CHECKED_IN',{key:key()});});
 test('REC-004','Cancelled appointment cannot check in',['APT-010'],async()=>{await post(R+`/appointments/${a2.appointmentId}/check-in`,{expectedVersion:1},409,'INVALID_APPOINTMENT_STATE',{key:key()});});
 test('VIS-001','Visit read by appointment and detail',['REC-001'],async()=>{eq((await get(R+`/visits/by-appointment/${moved.newAppointmentId}`)).data.id,visit.visitId);eq((await get(R+`/visits/${visit.visitId}`)).data.assignment.doctorId,doctor.practitionerId);});
 test('VIS-002','Visit cross-facility denial',['REC-001'],async()=>{await get(R+`/visits/${visit.visitId}`,404,'VISIT_NOT_FOUND',{token:other});});
 test('VIS-003','List visits in service day',['REC-001'],async()=>{const r=await get(R+`/visits?${query()}`);check(r.data.some(x=>x.id===visit.visitId));});
 test('QUE-001','Queue detail and room listing',['REC-001'],async()=>{const r=await get(Q+`/entries/${entry}`);eq(r.data.status,'WAITING');check((await get(Q+`/rooms/${room.id}/entries?serviceDate=${day}`)).data.some(x=>x.id===entry));});
 test('QUE-002','Second check-in and FIFO ticket ordering',['REC-001','SLT-002','SVC-001'],async()=>{const b=await book(people[5],slots[6]);visit2=await ci(b);queue2=visit2.queue.entryId;check(visit2.queue.ticketNumber>visit.queue.ticketNumber);});
 test('QUE-003','Call-next selects first FIFO entry',['REC-001'],async()=>{queueKey=key();const r=await qact(`/rooms/${room.id}/call-next`,{serviceDate:day},queueKey);eq(r.entry.id,entry);eq(r.entry.status,'CALLED');eq((await row('queue_entries',entry)).status,'CALLED');});
 test('QUE-004','Call replay and no new event',['QUE-003'],async()=>{const n=await count('queue_events',{queueEntryId:oid(entry)});const r=await post(Q+`/rooms/${room.id}/call-next`,{serviceDate:day},200,undefined,{key:queueKey});eq(r.replayed,true);eq(await count('queue_events',{queueEntryId:oid(entry)}),n);});
 test('QUE-005','Busy room rejects another call',['QUE-003'],async()=>{await post(Q+`/rooms/${room.id}/call-next`,{serviceDate:day},409,'QUEUE_ROOM_BUSY',{key:key()});});
 test('QUE-006','Recall increments call count',['QUE-003'],async()=>{const e=await row('queue_entries',entry);const r=await qact(`/entries/${entry}/recall`,{expectedVersion:e.version});eq(r.entry.status,'CALLED');eq(r.entry.callCount,e.callCount+1);});
 test('QUE-007','Wrong doctor cannot start service',['QUE-003'],async()=>{const e=await row('queue_entries',entry);await post(Q+`/entries/${entry}/start-service`,{expectedVersion:e.version},403,'FORBIDDEN',{key:key(),token:wrongDoctor});});
 test('QUE-008','Assigned doctor starts service',['QUE-003'],async()=>{const e=await row('queue_entries',entry);const r=await qact(`/entries/${entry}/start-service`,{expectedVersion:e.version},key(),doctorToken);eq(r.entry.status,'IN_SERVICE');eq((await row('visits',visit.visitId)).status,'IN_EXAMINATION');});
 test('CLN-001','Clinical context denies missing service key',['REC-001'],async()=>{await get(`/internal/s3/visits/${visit.visitId}/clinical-context?intent=READ`,401,'INTERNAL_CALLER_UNAUTHORIZED',{token:doctorToken});});
 test('CLN-002','Assigned doctor gets clinical context',['QUE-008'],async()=>{const r=await get(`/internal/s3/visits/${visit.visitId}/clinical-context?intent=READ`,200,undefined,{token:doctorToken,internal:internalKey});eq(r.data.visit.id,visit.visitId);eq(r.data.visit.status,'IN_EXAMINATION');eq(r.data.permission,'cln.record.read');});
 test('CLN-003','Unassigned doctor cannot see visit',['QUE-008'],async()=>{await get(`/internal/s3/visits/${visit.visitId}/clinical-context?intent=READ`,404,'VISIT_NOT_FOUND',{token:wrongDoctor,internal:internalKey});});
 test('CLN-004','Nurse cannot write intake after examination starts',['QUE-008'],async()=>{await get(`/internal/s3/visits/${visit.visitId}/clinical-context?intent=NURSING_WRITE`,409,'INVALID_VISIT_STATE',{token:nurseToken,internal:internalKey});});
 test('QUE-009','Complete room service does not close clinical visit',['QUE-008'],async()=>{const e=await row('queue_entries',entry),v=await row('visits',visit.visitId);const r=await qact(`/entries/${entry}/complete-service`,{expectedVersion:e.version,expectedVisitVersion:v.version},key(),doctorToken);eq(r.entry.status,'DONE');const after=await row('visits',visit.visitId);eq(after.status,'IN_EXAMINATION');eq(after.clinicallyCompletedAt,null);eq(after.version,v.version+1);});
 test('QUE-010','Call second ticket then mark absent',['QUE-009','QUE-002'],async()=>{const r=await qact(`/rooms/${room.id}/call-next`,{serviceDate:day});eq(r.entry.id,queue2);const x=await qact(`/entries/${queue2}/mark-absent`,{expectedVersion:r.entry.version,reason:'Fixture absent'});eq(x.entry.status,'ABSENT');eq((await row('visits',visit2.visitId)).status,'CHECKED_IN');});
 test('QUE-011','Re-enqueue absent visit creates new ticket',['QUE-010'],async()=>{const v=await row('visits',visit2.visitId);const r=await post(Q+`/visits/${visit2.visitId}/enqueue`,{expectedVersion:v.version,reason:'Fixture return'},201,undefined,{key:key()});eq(r.data.entry.status,'WAITING');check(r.data.entry.id!==queue2);check(r.data.entry.ticketNumber>visit2.queue.ticketNumber);});
 test('QUE-012','Queue event history',['QUE-009'],async()=>{const r=await get(Q+`/entries/${entry}/events`);const types=r.data.map(x=>x.eventType);for(const t of ['CALLED','SERVICE_STARTED','COMPLETED'])check(types.includes(t),`MISSING_EVENT_${t}`);});
 test('POR-001','Public facilities list active facilities only',[],async()=>{const r=await get(P+'/catalog/facilities',200,undefined,{token:null});const ids=r.data.items.map(x=>x.id);check(ids.includes(f)&&ids.includes(f2)&&!ids.includes(fInactive));});
 test('POR-002','Public services and doctors',['SVC-001','CAT-009'],async()=>{const s=await get(P+`/catalog/services?facilityId=${f}`,200,undefined,{token:null});check(s.data.items.some(x=>x.id===serviceItem.id));const d=await get(P+`/doctors?facilityId=${f}&specialtyId=${specialty.id}`,200,undefined,{token:null});check(d.data.items.some(x=>x.id===doctor.practitionerId));});
 test('POR-003','Public slots exclude full and closed',['SLT-006','APT-012','CON-001'],async()=>{const r=await get(P+`/slots?facilityId=${f}&serviceId=${serviceItem.id}&${query()}`,200,undefined,{token:null});const ids=r.data.items.map(x=>x.id);check(ids.includes(slots[0].id));check(!ids.includes(slots[11].id)&&!ids.includes(slots[4].id));});
 test('POR-004','Patient can only see owned appointment',['APT-003'],async()=>{const r=await get(P+`/appointments/${a.appointmentId}`,200,undefined,{token:patientToken});eq(r.data.id,a.appointmentId);await get(P+`/appointments/${a.appointmentId}`,404,'APPOINTMENT_NOT_FOUND',{token:otherPatient});});
 test('POR-005','Portal rejects caller-supplied patientId',['SLT-002','SVC-001'],async()=>{await post(P+'/appointments',body(people[1],slots[7]),400,'INVALID_INPUT',{key:key(),token:patientToken});});
 test('POR-006','Patient creates appointment as self',['SLT-002','SVC-001'],async()=>{const r=await post(P+'/appointments',{slotId:slots[7].id,serviceId:serviceItem.id},201,undefined,{key:key(),token:patientToken});const x=await row('appointments',r.data.appointmentId);eq(x.patientId.toHexString(),people[0].patientId);eq(x.source,'PATIENT');});
 test('POR-007','Portal appointment list rejects missing JWT',[],async()=>{await get(P+`/appointments?${query()}`,401,'AUTHENTICATION_REQUIRED',{token:null});});
 test('CON-003','Capacity counters equal live appointment count',['SLT-002'],async()=>{for(const s of await db.collection('appointment_slots').find({facilityId:oid(f)}).toArray()){const n=await count('appointments',{slotId:s._id,status:{$in:['CONFIRMED','CHECKED_IN','COMPLETED','NO_SHOW']}});eq(s.reservedCount,n,`COUNTER_MISMATCH_${s._id}`);check(n<=s.capacity);}});
}
define();
try {
  mongoose=req('mongoose');const express=req('express');
  const repo=async(file,name,...args)=>new (await load('infrastructure/database/mongoose/repositories/'+file,name))(...args);
  const uc=async(file,name,...args)=>new (await load('application/usecases/'+file,name))(...args);
  const iam=async(file,name,config)=>new (await load('infrastructure/iam/'+file,name))(config);
  stage='connect-isolated';
  // No .env or production URI. Verify unique replica-set name before ANY mutation.
  await mongoose.connect(`mongodb://127.0.0.1:${port}/shms_access?directConnection=true&replicaSet=${replica}`,{autoCreate:false,autoIndex:false,serverSelectionTimeoutMS:8000});
  db=mongoose.connection.db;const hello=await db.admin().command({hello:1});
  check(db.databaseName==='shms_access'&&hello.setName===replica&&hello.isWritablePrimary,'ISOLATION_CHECK_FAILED');
  check((await db.listCollections().toArray()).length===0,'TEST_DATABASE_NOT_EMPTY');
  stage='indexes';
  const names=[['facility','FacilityModel'],['department','DepartmentModel'],['specialty','SpecialtyModel'],['room','RoomModel'],['service-catalog','ServiceCatalogModel'],['doctor-schedule','DoctorScheduleModel'],['appointment-slot','AppointmentSlotModel'],['appointment','AppointmentModel'],['visit','VisitModel'],['queue-entry','QueueEntryModel']];
  const models={};for(const [file,name] of names){const m=await load('infrastructure/database/mongoose/models/'+file+'.model',name);models[file]=m;await m.createCollection();await m.createIndexes();}
  stage='fixtures';
  const mkFacility=async(code,status='ACTIVE')=>(await models.facility.create({facilityCode:code,name:code,address:{line:'Fixture address',ward:'Fixture ward',district:'Fixture district',province:'Fixture province',countryCode:'VN'},timezone:'Asia/Ho_Chi_Minh',status,version:0}))._id.toHexString();
  f=await mkFacility('TEST-A');f2=await mkFacility('TEST-B');fInactive=await mkFacility('TEST-INACTIVE','INACTIVE');
  const storage=[['catalog-write-storage','initializeCatalogWriteStorage','assertCatalogWriteStorage','assertDoctorScheduleStorage'],['appointment-slot-storage','initializeAppointmentSlotStorage','assertAppointmentSlotStorage'],['appointment-storage','initializeAppointmentStorage','assertAppointmentStorage'],['appointment-reschedule-storage','initializeAppointmentRescheduleStorage','assertAppointmentRescheduleStorage'],['reception-storage','initializeReceptionStorage','assertReceptionStorage'],['queue-storage','initializeQueueStorage','assertQueueStorage']];
  for(const [file,init,...checks] of storage){const path='infrastructure/database/mongoose/repositories/'+file;await (await load(path,init))(mongoose.connection);for(const c of checks)await (await load(path,c))(mongoose.connection);}
  const {localDate, nextDate, localClock}=await import(pathToFileURL(join(service,'dist/domain/scheduling/doctor-schedule.js')).href);
  // Book tomorrow; use the existing injectable reception/queue clock on that service day.
  // No system clock change, no backdating production rows, no sleep until next day.
  day=nextDate(localDate(new Date(),'Asia/Ho_Chi_Minh'));range={fromDate:day,toDate:day};checkClock=()=>localClock('Asia/Ho_Chi_Minh')(day,480);
  actor={accountId:id(),staffId:id(),facilityId:f};otherActor={accountId:id(),staffId:id(),facilityId:f2};
  const docActor={accountId:id(),staffId:id(),facilityId:f};const wrongActor={accountId:id(),staffId:id(),facilityId:f};nurse={accountId:id(),staffId:id(),facilityId:f};
  doctor={practitionerId:docActor.staffId,staffCode:'TEST-DOCTOR',fullName:'Fixture Doctor',departmentId:null,specialtyIds:[],staffVersion:0};
  people=Array.from({length:8},(_,i)=>({patientId:id(),patientCode:`TEST-P${i+1}`,fullName:`Fixture Patient ${i+1}`,patientVersion:0,accountId:id(),facilityId:f}));
  stage='mock-iam';
  const mock=express();mock.use(express.json({limit:'8kb'}));
  mock.use((r,s,n)=>{if(r.get('x-shms-service-key')!==secret)return s.status(401).json({error:{code:'INTERNAL_CALLER_UNAUTHORIZED'}});if(failIam)return s.status(503).json({error:{code:'IAM_UNAVAILABLE'}});n();});
  const staffActor=r=>({[token]:actor,[other]:otherActor,[doctorToken]:docActor,[wrongDoctor]:wrongActor,[nurseToken]:nurse}[r.get('authorization')?.slice(7)]);
  const deny=(r,s)=>r.get('authorization')===`Bearer ${denied}`?s.status(403).json({error:{code:'FORBIDDEN'}}):s.status(401).json({error:{code:'INVALID_ACCESS_TOKEN'}});
  const decision=(r,a)=>({contractVersion:1,allowed:true,permission:r.body.permission,...a});
  mock.post('/internal/s2/catalog/authorize',(r,s)=>{const a=staffActor(r);if(!a)return deny(r,s);s.json({data:malformedIam?{contractVersion:99,allowed:true}:decision(r,a)});});
  mock.post('/internal/s3/clinical/authorize',(r,s)=>{const a=staffActor(r);if(!a)return deny(r,s);s.json({data:{...decision(r,a),jobType:a.staffId===nurse.staffId?'NURSE':'DOCTOR'}});});
  mock.post('/internal/s2/scheduling/practitioners',(r,s)=>{const a=staffActor(r);if(!a)return deny(r,s);const b=r.body;const eligible=a.facilityId===f&&!doctorUnavailable;let result;
    if(b.operation==='LIST'){result={items:eligible&&(!b.query.specialtyId||doctor.specialtyIds.includes(b.query.specialtyId))?[doctor]:[],page:b.query.page,limit:b.query.limit,hasMore:false};}
    else if(b.operation==='CHECK'&&eligible&&b.practitionerId===doctor.practitionerId&&doctor.specialtyIds.includes(b.specialtyId))result=doctor;
    else return s.status(422).json({error:{code:'PRACTITIONER_NOT_ELIGIBLE'}});
    s.json({data:{contractVersion:1,actor:decision(r,a),result}});});
  mock.post('/internal/s2/scheduling/patients/check',(r,s)=>{const a=staffActor(r);if(!a)return deny(r,s);const p=people.find(x=>x.patientId===r.body.patientId&&x.facilityId===a.facilityId);if(!p)return s.status(422).json({error:{code:'PATIENT_NOT_ELIGIBLE'}});s.json({data:{contractVersion:1,actor:decision(r,a),result:p}});});
  mock.post('/internal/s2/patient-portal/context',(r,s)=>{const p=r.get('authorization')===`Bearer ${patientToken}`?people[0]:r.get('authorization')===`Bearer ${otherPatient}`?people[1]:null;if(!p)return s.status(401).json({error:{code:'INVALID_ACCESS_TOKEN'}});s.json({data:{contractVersion:1,...p}});});
  mock.post('/internal/s2/patient-portal/doctors',(r,s)=>{const b=r.body,items=b.facilityId===f&&!doctorUnavailable&&(b.operation==='LIST'||b.ids?.includes(doctor.practitionerId))?[doctor]:[];s.json({data:{contractVersion:1,facilityId:b.facilityId,items,...(b.operation==='LIST'?{page:b.page,limit:b.limit,hasMore:false}:{})}});});
  const config={baseUrl:await listen(mock),sharedKey:secret,timeoutMs:3000};
  stage='compose-s2';
  const authorization=await iam('http-catalog-authorization','HttpCatalogAuthorization',config);
  const doctors=await iam('http-practitioner-directory','HttpPractitionerDirectory',config);
  const patients=await iam('http-booking-patient-directory','HttpBookingPatientDirectory',config);
  const clinicalAuth=await iam('http-clinical-authorization','HttpClinicalAuthorization',config);
  const conn=mongoose.connection;
  const catalog=await repo('mongo-catalog-read.repository','MongoCatalogReadRepository');
  const schedules=await repo('mongo-doctor-schedule.repository','MongoDoctorScheduleRepository',conn);
  const slotRepo=await repo('mongo-appointment-slot.repository','MongoAppointmentSlotRepository',conn);
  const appointments=await repo('mongo-appointment.repository','MongoAppointmentRepository',conn);
  const receptionRepo=await repo('mongo-reception.repository','MongoReceptionRepository',conn,checkClock);
  const queueRepo=await repo('mongo-queue.repository','MongoQueueRepository',conn,checkClock);
  const health=await load('infrastructure/database/mongoose/mongo-database-health','MongoDatabaseHealth');
  const portal=await (await load('main/create-patient-portal-module','createPatientPortalModule'))(conn,config);
  const clinical=await uc('clinical-visit-context.use-case','ClinicalVisitContextUseCase',clinicalAuth,receptionRepo,catalog);
  const clinicalRouter=(await load('presentation/http/clinical-context.routes','createClinicalContextRouter'))(clinical,internalKey);
  const app=(await load('presentation/http/create-app','createApp'))(
    await uc('check-readiness.use-case','CheckReadinessUseCase',new health(conn)),
    await uc('read-catalog.use-case','ReadCatalogUseCase',authorization,catalog),
    await uc('write-catalog.use-case','WriteCatalogUseCase',authorization,await repo('mongo-catalog-write.repository','MongoCatalogWriteRepository',conn)),
    await uc('service-catalog.use-cases','ServiceCatalogUseCases',authorization,catalog,await repo('mongo-service-catalog.repository','MongoServiceCatalogRepository',conn)),
    await uc('doctor-schedule.use-cases','DoctorScheduleUseCases',authorization,catalog,doctors,schedules),
    await uc('appointment-slot.use-cases','AppointmentSlotUseCases',authorization,catalog,doctors,schedules,slotRepo),
    await uc('appointment.use-cases','AppointmentUseCases',authorization,catalog,patients,doctors,slotRepo,appointments),
    await uc('reschedule-appointment.use-case','RescheduleAppointmentUseCase',authorization,catalog,patients,doctors,slotRepo,appointments),
    await uc('reception.use-cases','ReceptionUseCases',authorization,catalog,appointments,patients,doctors,receptionRepo),
    await uc('queue.use-cases','QueueUseCases',authorization,queueRepo),express.Router(),portal.router,clinicalRouter);
  base=await listen(app);stage='tests';
  for(const t of tests){const start=Date.now();const missing=t.deps.filter(d=>results.find(r=>r.id===d)?.status!=='PASS');let status='PASS',detail='';if(missing.length){status='SKIP';detail='PREREQUISITE_NOT_PASS: '+missing.join(',');}else try{await t.fn();}catch(e){status='FAIL';detail=diag(e);}const r={id:t.id,name:t.name,status,detail,durationMs:Date.now()-start};results.push(r);console.log(`${status} ${t.id} ${t.name}${detail?' | '+detail:''}`);}
} catch(e){console.error(`BLOCKED ${stage}: ${diag(e)}`);for(const t of tests.filter(t=>!results.some(r=>r.id===t.id)))results.push({id:t.id,name:t.name,status:'SKIP',detail:`SETUP_BLOCKED_${stage}: ${diag(e)}`,durationMs:0});process.exitCode=1;}
finally {
  for(const server of servers.reverse())await new Promise(resolve=>{server.close(resolve);server.closeAllConnections?.();});
  if(mongoose)try{await mongoose.disconnect();}catch{process.exitCode=1;}
  mkdirSync(report,{recursive:true});const summary={total:results.length,pass:results.filter(r=>r.status==='PASS').length,fail:results.filter(r=>r.status==='FAIL').length,skip:results.filter(r=>r.status==='SKIP').length};
  writeFileSync(join(report,'report.json'),JSON.stringify({stage,summary,results},null,2));writeFileSync(join(report,'report.csv'),'id,name,status,detail,durationMs\r\n'+results.map(r=>[r.id,r.name,r.status,r.detail,r.durationMs].map(csv).join(',')).join('\r\n')+'\r\n');
  console.log('Summary:',JSON.stringify(summary));if(summary.pass!==tests.length)process.exitCode=1;
}
