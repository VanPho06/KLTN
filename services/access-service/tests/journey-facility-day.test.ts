import test from 'node:test';
import assert from 'node:assert/strict';
import { auditJourneyFacilityDay, validJourneyServiceDate, GetJourneyFacilityDayEvidenceUseCase } from '../src/application/usecases/get-journey-facility-day-evidence.use-case.js';
import type { JourneyFacilityDayState } from '../src/application/ports/journey-facility-day.repository.js';
import type { CatalogAuthorizationPort } from '../src/application/ports/catalog-authorization.port.js';

const f='a'.repeat(24), v='b'.repeat(24), req='c'.repeat(24), sp='d'.repeat(24), doc='e'.repeat(24), room='f'.repeat(24);
const q='1'.repeat(24), apt='2'.repeat(24),slot='3'.repeat(24);
const date='2026-11-03';
const today='2026-11-03T01:30:00.000Z';
function sample():JourneyFacilityDayState {return {
  facilityId:f,serviceDate:date,facilityStatus:'ACTIVE',timeZone:'Asia/Ho_Chi_Minh',
  requests:[{id:req,visitId:v,serviceDate:date,status:'REQUESTED',primarySpecialtyId:sp,requestedSpecialtyIds:[sp,'4'.repeat(24)],version:0}],
  visits:[{id:v,serviceDate:date,status:'CLINICALLY_COMPLETED',mode:'IN_PERSON',specialtyId:sp,doctorId:doc,roomId:room,version:2}],
  queues:[{id:q,visitId:v,status:'DONE',active:false,doctorId:doc,roomId:room,version:3,inServiceAt:'2026-11-03T01:00:00.000Z'}],
  appointments:[{id:apt,slotId:slot,status:'CONFIRMED',doctorId:doc,startAt:'2026-11-03T02:00:00.000Z',endAt:'2026-11-03T02:30:00.000Z',version:0}],
  slots:[{id:slot,doctorId:doc,roomId:room,mode:'IN_PERSON',startAt:'2026-11-03T02:00:00.000Z',endAt:'2026-11-03T02:30:00.000Z',version:0}],
};}
const audit=(s:JourneyFacilityDayState)=>auditJourneyFacilityDay(s,f,date,today);
const has=(s:JourneyFacilityDayState,code:string)=>audit(s).readiness.blockers.includes(code);

test('facility day reader returns bounded counts and no patient PII',()=>{
  const data=audit(sample());
  assert.equal(data.counts.pendingRequests,1);
  assert.deepEqual(data.pendingVisitIds,[v]);
  assert.equal(JSON.stringify(data).includes('patientName'),false);
  assert.equal(data.readiness.facilityDayEnumerationComplete,true);
  assert.equal(data.readiness.occupancyComplete,false);
});
test('never claims it can compile or Apply',()=>{
  const data=audit(sample());
  assert.equal(data.readiness.readyForD33,false);
  assert.equal(data.readiness.readyForApply,false);
  assert.ok(data.readiness.blockers.includes('S2_REALTIME_OCCUPANCY_NOT_YET_PROVEN'));
});
test('queue IN_SERVICE has no verified end and is blocked',()=>{
  const s=sample();s.queues[0]!.status='IN_SERVICE';s.queues[0]!.active=true;
  assert.equal(has(s,'LIVE_QUEUE_HAS_UNKNOWN_END'),true);
});
test('missing S2 Visit for Journey request is blocked',()=>{
  const s=sample();s.visits=[];
  assert.equal(has(s,'JOURNEY_PRIMARY_VISIT_MISMATCH'),true);
  assert.equal(audit(s).readiness.facilityDayEnumerationComplete,false);
});
test('missing primary queue is blocked',()=>{
  const s=sample();s.queues=[];
  assert.equal(has(s,'JOURNEY_PRIMARY_QUEUE_MISSING'),true);
});
test('appointment missing slot is blocked',()=>{
  const s=sample();s.slots=[];
  assert.equal(has(s,'APPOINTMENT_SLOT_INCONSISTENT'),true);
});
test('doctor/slot mismatch is blocked',()=>{
  const s=sample();s.slots[0]!.doctorId='9'.repeat(24);
  assert.equal(has(s,'APPOINTMENT_SLOT_INCONSISTENT'),true);
});
test('primary Visit waiting not accepted for D3.3 pilot',()=>{
  const s=sample();s.visits[0]!.status='WAITING';
  assert.equal(has(s,'PRIMARY_VISIT_NOT_COMPLETED_FOR_D33_PILOT'),true);
});
test('invalid and non-existent calendar dates rejected',()=>{
  for(const x of ['2026-02-30','2026-11-3','2026-13-01','2026-02-29'])
    assert.throws(()=>validJourneyServiceDate(x));
  assert.equal(validJourneyServiceDate('2028-02-29'),'2028-02-29');
});
test('wrong facility scope blocks enumeration',()=>{
  const s=sample();s.facilityId='9'.repeat(24);
  assert.equal(has(s,'S2_FACILITY_SCOPE_INVALID'),true);
  assert.equal(audit(s).readiness.facilityDayEnumerationComplete,false);
});
test('same evidence order yields stable hash',()=>{
  const s=sample(),x=audit(s).sourceHash;
  s.queues=[...s.queues].reverse();s.visits=[...s.visits].reverse();
  assert.equal(audit(s).sourceHash,x);
});
test('Use Case scopes facility via permission and repository',async()=>{
  let passedFacility='',passedDate='';
  const authorization:CatalogAuthorizationPort={
    authorize:async(_token,p)=>{assert.equal(p,'vis.visit.read');return {accountId:req,staffId:doc,facilityId:f};}
  };
  const useCase=new GetJourneyFacilityDayEvidenceUseCase(authorization,{
    readFacilityDay:async(facility,day)=>{passedFacility=facility;passedDate=day;return sample();}
  },()=>new Date(today));
  const result=await useCase.execute('token',date);
  assert.equal(passedFacility,f);assert.equal(passedDate,date);
  assert.equal(result.readiness.readyForApply,false);
});
