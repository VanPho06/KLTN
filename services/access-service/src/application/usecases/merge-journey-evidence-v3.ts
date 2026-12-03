import type { JourneyPlanningEvidenceBatch } from './build-journey-preview-scenario.js';

type Batch = JourneyPlanningEvidenceBatch;
export interface CollectedJourneyEvidence {
  batch: Batch; day: string; facilityHash: string; patientId: string;
}
function check(ok:unknown, code:string): asserts ok { if(!ok)throw new Error(code); }
const id=/^[a-f0-9]{24}$/;
const canonical=(value:unknown):string=>JSON.stringify(value,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
function earliest(a:string,b:string){return Date.parse(a)<=Date.parse(b)?a:b;}
/** Merge only mutually consistent, already authorized evidence. No I/O or writes. */
export function mergeJourneyEvidenceV3(rows:CollectedJourneyEvidence[],pending:string[],nowLocal:string):Batch {
  check(rows.length>=2&&rows.length<=4&&rows.length===pending.length,'BATCH_SIZE_2_TO_4');
  check(new Set(pending).size===pending.length&&pending.every(x=>id.test(x)),'INVALID_PENDING_IDS');
  const first=rows[0]!;const facility=first.batch.snapshots[0]?.facilityId;
  const visits=new Set<string>(),patients=new Set<string>();
  const practitioners=new Map<string,Batch['practitioners'][number]>();
  const occupancy=new Map<string,Batch['occupancy'][number]>();
  const candidates=new Map<string,string>();
  for(const row of rows){
    check(row.day===first.day&&row.day===nowLocal.slice(0,10)&&row.facilityHash===first.facilityHash&&/^[a-f0-9]{64}$/.test(row.facilityHash),'FACILITY_DAY_CHANGED');
    check(row.batch.facilityDayEnumerationComplete&&row.batch.snapshots.length===1&&row.batch.clinicalPlans.length===1,'INCOMPLETE_EVIDENCE');
    const snap=row.batch.snapshots[0]!; const plan=row.batch.clinicalPlans[0]!;const visit=snap.request.visitId;
    check(snap.facilityId===facility&&snap.serviceDate===row.day&&plan.facilityId===facility&&plan.visitId===visit&&pending.includes(visit)&&!visits.has(visit),'VISIT_SCOPE_MISMATCH');
    check(id.test(row.patientId)&&!patients.has(row.patientId),'DUPLICATE_PATIENT');patients.add(row.patientId);visits.add(visit);
    // The existing compiler pools all schedules for a specialty. Refuse differing candidate sets
    // for the same specialty, rather than broaden the per-visit evidence silently.
    for(const step of snap.steps.filter(s=>s.kind==='ADDITIONAL')){
      const set=canonical(snap.resources.filter(r=>r.specialtyId===step.specialtyId).sort((a,b)=>a.scheduleId.localeCompare(b.scheduleId)));
      const prior=candidates.get(step.specialtyId);check(prior===undefined||prior===set,'CANDIDATE_SET_CHANGED');candidates.set(step.specialtyId,set);
    }
    for(const p of row.batch.practitioners){
      check(p.facilityId===facility,'PRACTITIONER_SCOPE_MISMATCH');const old=practitioners.get(p.practitionerId);
      if(old){check(canonical({...old,verifiedAt:null})===canonical({...p,verifiedAt:null}),'PRACTITIONER_CHANGED');practitioners.set(p.practitionerId,{...p,verifiedAt:earliest(old.verifiedAt,p.verifiedAt)});}else practitioners.set(p.practitionerId,p);
    }
    for(const o of row.batch.occupancy){
      check(o.facilityId===facility,'OCCUPANCY_SCOPE_MISMATCH');const key=o.kind+':'+o.resourceId;const old=occupancy.get(key);
      if(old){check(canonical({...old,capturedAt:null})===canonical({...o,capturedAt:null}),'OCCUPANCY_CHANGED');occupancy.set(key,{...o,capturedAt:earliest(old.capturedAt,o.capturedAt)});}else occupancy.set(key,o);
    }
  }
  check(visits.size===pending.length,'PENDING_SET_CHANGED');
  return {nowLocal,facilityDayEnumerationComplete:true,snapshots:rows.map(r=>r.batch.snapshots[0]!),clinicalPlans:rows.map(r=>r.batch.clinicalPlans[0]!),practitioners:[...practitioners.values()],occupancy:[...occupancy.values()]};
}
