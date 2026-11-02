import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildJourneyPreviewScenario, type JourneyPlanningEvidenceBatch} from '../src/application/usecases/build-journey-preview-scenario.js';
const FAC='aaaaaaaaaaaaaaaaaaaaaaaa', VIS='bbbbbbbbbbbbbbbbbbbbbbbb';
const DOC='cccccccccccccccccccccccc', ROOM='dddddddddddddddddddddddd';
const SCHED='eeeeeeeeeeeeeeeeeeeeeeee', SPECIAL='ffffffffffffffffffffffff', PRI='111111111111111111111111';
const NOW='2026-11-03T08:10:00+07:00', stamp='2026-11-03T08:09:30+07:00';
export function fixture():JourneyPlanningEvidenceBatch {
  return {nowLocal:NOW,facilityDayEnumerationComplete:true,
    snapshots:[{schemaVersion:'shms.ai.journey-operational-snapshot.v2-s2-only',
      generatedAt:stamp,facilityId:FAC,serviceDate:'2026-11-03',timeZone:'Asia/Ho_Chi_Minh',
      sourceHash:'a'.repeat(64),request:{visitId:VIS,status:'REQUESTED',primarySpecialtyId:PRI},
      primaryVisit:{status:'CLINICALLY_COMPLETED',checkedInAt:'2026-11-03T07:30:00+07:00'},
      steps:[{specialtyId:PRI,kind:'PRIMARY'},{specialtyId:SPECIAL,kind:'ADDITIONAL'}],
      resources:[{scheduleId:SCHED,scheduleVersion:1,doctorId:DOC,roomId:ROOM,roomVersion:1,
        specialtyId:SPECIAL,windows:[{startMinute:480,endMinute:720}]}]}],
    clinicalPlans:[{visitId:VIS,facilityId:FAC,source:'S3',status:'APPROVED',clinicalVersion:5,
      confirmedAt:'2026-11-03T07:45:00+07:00',observedAt:stamp,
      steps:[{stepId:'CARDIO',specialtyId:SPECIAL,serviceCode:'EXAM_CARDIO',
        serviceType:'EXAM',durationMinutes:20,dependsOn:[],resultLagMinutes:0}]}],
    practitioners:[{practitionerId:DOC,facilityId:FAC,source:'S1',specialtyIds:[SPECIAL],staffVersion:3,verifiedAt:stamp,eligibilityConfirmed:true}],
    occupancy:[{resourceId:DOC,kind:'DOCTOR',facilityId:FAC,source:'S2',capturedAt:stamp,complete:true,
      busyIntervals:[{startMinute:490,endMinute:520}]},
      {resourceId:ROOM,kind:'ROOM',facilityId:FAC,source:'S2',capturedAt:stamp,complete:true,
        busyIntervals:[{startMinute:490,endMinute:530}]}]};
}
function blockers(x:JourneyPlanningEvidenceBatch) {
  const result=buildJourneyPreviewScenario(x);
  assert.equal(result.status,'BLOCKED');
  return result.status==='BLOCKED'?result.blockers:[];
}
test('valid evidence builds a preview-only resource bundle input',()=>{
  const result=buildJourneyPreviewScenario(fixture());
  assert.equal(result.status,'PREVIEW_INPUT_READY');
  if(result.status!=='PREVIEW_INPUT_READY')return;
  assert.equal(result.readyForApply,false);
  assert.equal(result.previewOnly,true);
  assert.equal(result.scenario.patients[0]?.arriveAtMinute,490);
  assert.deepEqual(result.scenario.patients[0]?.steps[0]?.resourceBundles[0]?.resourceIds,
    [`D:${DOC}`,`R:${ROOM}`,`W:${SCHED}`]);
  assert.equal(result.scenario.resources.length,3);
  assert.equal(result.scenario.resources.find(r=>r.id===`R:${ROOM}`)?.busyIntervals[0]?.end,530);
  assert.equal(result.scenario.resources.find(r=>r.id===`W:${SCHED}`)?.windows[0]?.start,490);
});
test('without trusted facility-wide enumeration, never builds scenario',()=>{
  const input=fixture();input.facilityDayEnumerationComplete=false;
  assert.ok(blockers(input).includes('S2_FACILITY_DAY_BATCH_NOT_VERIFIED'));
});
test('missing S3 clinical confirmation is blocked',()=>{
  const input=fixture();input.clinicalPlans=[];
  assert.ok(blockers(input).includes('INCOMPLETE_OR_DUPLICATE_S3_CLINICAL_PLANS'));
});
test('S1 doctor missing active specialty proof is blocked',()=>{
  const input=fixture();input.practitioners[0]!.specialtyIds=[];
  assert.ok(blockers(input).some(c=>c.startsWith('S1_DOCTOR_NOT_VERIFIED')));
});
test('S2 occupancy missing is blocked even if schedule is published',()=>{
  const input=fixture();input.occupancy=[];
  assert.ok(blockers(input).some(c=>c.startsWith('S2_FIXED_OCCUPANCY_NOT_VERIFIED')));
});
test('primary queue remains immutable; requires completed primary Visit in pilot',()=>{
  const input=fixture();input.snapshots[0]!.primaryVisit.status='WAITING';
  assert.ok(blockers(input).some(c=>c.startsWith('PRIMARY_VISIT_NOT_COMPLETED')));
});
test('expired S2 snapshot blocks rather than using stale load data',()=>{
  const input=fixture();input.snapshots[0]!.generatedAt='2026-11-03T07:00:00+07:00';
  assert.ok(blockers(input).includes('STALE_OR_MISMATCHED_S2_SNAPSHOT'));
});
test('an unrequested specialty cannot be treated as a clinical order',()=>{
  const input=fixture();input.clinicalPlans[0]!.steps[0]!.specialtyId='999999999999999999999999';
  assert.ok(blockers(input).some(c=>c.startsWith('INVALID_CLINICAL_STEP')));
});
test('only S2-provided schedule tuple is allowed, not doctor-room cartesian join',()=>{
  const input=fixture();const result=buildJourneyPreviewScenario(input);
  assert.equal(result.status,'PREVIEW_INPUT_READY');
  if(result.status==='PREVIEW_INPUT_READY'){
    assert.equal(result.scenario.patients[0]!.steps[0]!.resourceBundles.length,1);
    assert.equal(result.scenario.patients[0]!.steps[0]!.resourceBundles[0]!.id,`B:${SCHED}`);
  }
});
test('overlapping occupancy blocks fail closed',()=>{
  const input=fixture();input.occupancy[0]!.busyIntervals.push({startMinute:500,endMinute:540});
  assert.ok(blockers(input).some(c=>c.startsWith('OVERLAPPING_FIXED_BUSY')));
});
test('multiple patients share the same doctor and room resource, not duplicated resources',()=>{
  const input=fixture();
  const second='222222222222222222222222';
  input.snapshots.push({...structuredClone(input.snapshots[0]!),sourceHash:'b'.repeat(64),
    request:{...input.snapshots[0]!.request,visitId:second}});
  input.clinicalPlans.push({...structuredClone(input.clinicalPlans[0]!),visitId:second});
  const result=buildJourneyPreviewScenario(input);
  assert.equal(result.status,'PREVIEW_INPUT_READY');
  if(result.status==='PREVIEW_INPUT_READY'){
    assert.equal(result.scenario.patients.length,2);
    assert.equal(result.scenario.resources.filter(r=>r.kind==='DOCTOR').length,1);
    assert.equal(result.scenario.resources.filter(r=>r.kind==='ROOM').length,1);
    assert.equal(result.scenario.resources.filter(r=>r.kind==='SCHEDULE').length,1);
  }
});
test('same schedule ID with inconsistent versions across snapshots blocks',()=>{
  const input=fixture();
  const second='222222222222222222222222';
  const next=structuredClone(input.snapshots[0]!);
  next.request.visitId=second;next.sourceHash='b'.repeat(64);
  next.resources[0]!.scheduleVersion=2;
  input.snapshots.push(next);
  input.clinicalPlans.push({...structuredClone(input.clinicalPlans[0]!),visitId:second});
  assert.ok(blockers(input).includes('CONFLICTING_S2_SCHEDULE_VERSION'));
});
test('clinical evidence observed long after approval is allowed, unlike stale read',()=>{
  const input=fixture();
  input.clinicalPlans[0]!.confirmedAt='2026-11-03T07:00:00+07:00';
  assert.equal(buildJourneyPreviewScenario(input).status,'PREVIEW_INPUT_READY');
  input.clinicalPlans[0]!.observedAt='2026-11-03T07:00:00+07:00';
  assert.ok(blockers(input).some(c=>c.startsWith('S3_PLAN_NOT_VERIFIED')));
});
