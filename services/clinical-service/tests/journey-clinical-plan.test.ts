import test from 'node:test';
import assert from 'node:assert/strict';
import { checkApprovedJourneySteps } from '../src/domain/clinical-journey-plan.js';
import { parseApproveJourneyClinicalPlan } from '../src/application/validation/journey-clinical-plan-input.js';
import { JourneyClinicalPlanUseCases } from '../src/application/usecases/journey-clinical-plan.use-cases.js';
import type { ClinicalContext,ClinicalContextPort } from '../src/application/ports/clinical-context.port.js';
import type { JourneyClinicalPlanRepository } from '../src/application/ports/journey-clinical-plan.repository.js';
import { ClinicalError } from '../src/application/errors/clinical.error.js';

const facilityId='7f528d010000000000000001';
const visitId='6ae7b9e27d417770f7a9e21b';
const specialtyA='6ae7b9e27d417770f7a9e22a';
const specialtyB='6ae7b9e27d417770f7a9e22b';
const steps=[
  {stepId:'cardiology',specialtyId:specialtyA,serviceCode:'EXAM_CARDIO',serviceType:'EXAM' as const,durationMinutes:25,resultLagMinutes:0 as const,dependsOn:[] as string[]},
  {stepId:'ent',specialtyId:specialtyB,serviceCode:'EXAM_ENT',serviceType:'EXAM' as const,durationMinutes:15,resultLagMinutes:0 as const,dependsOn:['cardiology']},
];
const body={expectedVisitVersion:4,confirmed:true,steps};
const key='journey-proof-000001';
const context:ClinicalContext={actor:{accountId:'6ae7b9e27d417770f7a9e200',staffId:'6ae7b9e27d417770f7a9e201',facilityId},visit:{
  id:visitId,facilityId,patientId:'6ae7b9e27d417770f7a9e202',visitCode:'V-1',doctorId:'6ae7b9e27d417770f7a9e201',
  roomId:'6ae7b9e27d417770f7a9e203',mode:'IN_PERSON',status:'IN_EXAMINATION',version:4,serviceDate:'2026-11-02',timeZone:'Asia/Ho_Chi_Minh',
  patientSnapshot:{patientCode:'P-1',fullName:'Person'},
}};
function fake(state:ClinicalContext=context) {
  const calls:string[]=[];
  const port:ClinicalContextPort={resolve:async(_token,id,intent)=>{
    calls.push(`${id}:${intent}`);
    if (id!==visitId) throw new ClinicalError('VISIT_NOT_FOUND','missing');
    return state;
  }};
  let stored:any=null;let writes=0;
  const repo:JourneyClinicalPlanRepository={
    approve:async(c,cmd)=>{
      writes++;
      stored={visitId:c.visit.id,facilityId:c.actor.facilityId,clinicalVersion:1,source:'S3',status:'APPROVED',confirmedAt:'2026-11-02T00:00:00Z',observedAt:'2026-11-02T00:00:00Z',steps:cmd.steps};
      return {plan:stored,replayed:false};
    },
    find:async()=>stored,
  };
  return {use:new JourneyClinicalPlanUseCases(port,repo),calls, getWrites:()=>writes};
}

test('two explicit EXAM steps with dependency are valid',()=>{
  assert.deepEqual(checkApprovedJourneySteps(steps),[]);
  assert.equal(parseApproveJourneyClinicalPlan(body,key).steps[1]?.dependsOn[0],'cardiology');
});
test('rejection: cyclic dependency',()=>{
  assert.ok(checkApprovedJourneySteps([
    {...steps[0]!,dependsOn:['ent']},steps[1]!,
  ]).includes('INVALID_OR_CYCLIC_DEPENDENCY'));
});
test('rejection: unknown dependency',()=>{
  assert.ok(checkApprovedJourneySteps([{...steps[0]!,dependsOn:['missing']}]).length>0);
});
test('rejection: duplicate step id',()=>{
  assert.ok(checkApprovedJourneySteps([steps[0]!,{...steps[1]!,stepId:'cardiology'}]).length>0);
});
test('rejection: unapproved payload',()=>{
  assert.throws(()=>parseApproveJourneyClinicalPlan({...body,confirmed:false},key),ClinicalError);
});
test('rejection: unknown input field',()=>{
  assert.throws(()=>parseApproveJourneyClinicalPlan({...body,patientName:'leak'},key),ClinicalError);
});
test('rejection: malformed idempotency key and time',()=>{
  assert.throws(()=>parseApproveJourneyClinicalPlan(body,'short'),ClinicalError);
  assert.throws(()=>parseApproveJourneyClinicalPlan({...body,steps:[{...steps[0]!,durationMinutes:0}]},key),ClinicalError);
});
test('authorized assigned doctor can approve during examination',async()=>{
  const x=fake();const result=await x.use.approve('token',visitId,body,{},key);
  assert.equal(result.plan.status,'APPROVED');assert.equal(x.getWrites(),1);
  assert.deepEqual(x.calls,[`${visitId}:SIGN`]);
});
test('no writes if visit not IN_EXAMINATION',async()=>{
  const x=fake({...context,visit:{...context.visit,status:'WAITING'}});
  await assert.rejects(x.use.approve('token',visitId,body,{},key));
  assert.equal(x.getWrites(),0);
});
test('no writes if visit version differs',async()=>{
  const x=fake({...context,visit:{...context.visit,version:5}});
  await assert.rejects(x.use.approve('token',visitId,body,{},key));
  assert.equal(x.getWrites(),0);
});
test('GET uses READ permission; not found explicitly NOT_CONFIRMED',async()=>{
  const x=fake();const result=await x.use.read('token',visitId,{});
  assert.deepEqual(result,{status:'NOT_CONFIRMED',plan:null});
  assert.deepEqual(x.calls,[`${visitId}:READ`]);
});
test('GET rejects unexpected query',async()=>{
  const x=fake();await assert.rejects(x.use.read('token',visitId,{other:1}));
  assert.equal(x.calls.length,0);
});
