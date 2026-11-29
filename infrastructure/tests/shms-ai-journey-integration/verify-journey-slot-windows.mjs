// Run from SHMS root after building @shms/access-service. No database or Docker.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const { buildJourneyPreviewScenario: compile } = await import(pathToFileURL(resolve(process.cwd(), 'services/access-service/dist/application/usecases/build-journey-preview-scenario.js')).href);
function evidenceFixture(){const id=n=>n.toString(16).padStart(24,'0'), facility=id(1),visit=id(2),primary=id(3),sp=id(4),dr=id(5),rm=id(6),sc=id(7),time='2026-01-01T08:00:00+07:00';return {nowLocal:time,facilityDayEnumerationComplete:true,snapshots:[{schemaVersion:'shms.ai.journey-operational-snapshot.v2-s2-only',generatedAt:time,facilityId:facility,serviceDate:'2026-01-01',timeZone:'Asia/Ho_Chi_Minh',sourceHash:'a'.repeat(64),request:{visitId:visit,status:'REQUESTED',primarySpecialtyId:primary},primaryVisit:{status:'CLINICALLY_COMPLETED',checkedInAt:time},steps:[{specialtyId:primary,kind:'PRIMARY'},{specialtyId:sp,kind:'ADDITIONAL'}],resources:[{scheduleId:sc,scheduleVersion:1,doctorId:dr,roomId:rm,roomVersion:1,specialtyId:sp,windows:[{startMinute:510,endMinute:540},{startMinute:540,endMinute:570}],strictSlotWindows:true}]}],clinicalPlans:[{visitId:visit,facilityId:facility,clinicalVersion:1,status:'APPROVED',source:'S3',confirmedAt:time,observedAt:time,steps:[{stepId:'A',specialtyId:sp,serviceCode:'EXAM_A',serviceType:'EXAM',durationMinutes:30,dependsOn:[],resultLagMinutes:0}]}],practitioners:[{practitionerId:dr,facilityId:facility,specialtyIds:[sp],staffVersion:1,source:'S1',verifiedAt:time,eligibilityConfirmed:true}],occupancy:[{resourceId:dr,kind:'DOCTOR',facilityId:facility,source:'S2',capturedAt:time,complete:true,busyIntervals:[]},{resourceId:rm,kind:'ROOM',facilityId:facility,source:'S2',capturedAt:time,complete:true,busyIntervals:[]}]};}
function resource(b) { return b.snapshots[0].resources[0]; }
function scheduleWindows(r) {
  assert.equal(r.status, 'PREVIEW_INPUT_READY', JSON.stringify(r.blockers));
  return r.scenario.resources.find(x => x.kind === 'SCHEDULE').windows;
}
test('CMP-006: keep adjacent strict slot boundaries', () => {
  assert.deepEqual(scheduleWindows(compile(evidenceFixture())), [{start:510,end:540},{start:540,end:570}]);
});
test('Strict slot: do not clip an already-started slot or include one starting now', () => {
  const b = evidenceFixture();
  resource(b).windows = [{startMinute:465,endMinute:495},{startMinute:510,endMinute:540}];
  assert.deepEqual(scheduleWindows(compile(b)), [{start:510,end:540}]);
  resource(b).windows = [{startMinute:480,endMinute:510},{startMinute:510,endMinute:540}];
  assert.deepEqual(scheduleWindows(compile(b)), [{start:510,end:540}]);
});
test('Strict slot: reject 20-minute and 60-minute steps', () => {
  for (const duration of [20,60]) {
    const b = evidenceFixture();
    b.clinicalPlans[0].steps[0].durationMinutes = duration;
    assert.equal(compile(b).status, 'BLOCKED');
  }
});
test('Strict slot: reject malformed 60-minute window', () => {
  const b = evidenceFixture();
  resource(b).windows = [{startMinute:510,endMinute:570}];
  const r=compile(b);
  assert.equal(r.status,'BLOCKED');
  assert.ok(r.blockers.includes('INVALID_S2_SCHEDULE_CANDIDATE'));
});
test('Strict slot: reject overlapping windows', () => {
  const b = evidenceFixture();
  resource(b).windows = [{startMinute:510,endMinute:540},{startMinute:525,endMinute:555}];
  const r=compile(b);
  assert.equal(r.status,'BLOCKED');
  assert.ok(r.blockers.includes('INVALID_S2_SCHEDULE_CANDIDATE'));
});
test('Non-strict research scenario retains continuous availability', () => {
  const b = evidenceFixture();
  delete resource(b).strictSlotWindows;
  b.clinicalPlans[0].steps[0].durationMinutes = 60;
  assert.deepEqual(scheduleWindows(compile(b)), [{start:510,end:570}]);
});
