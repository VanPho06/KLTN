/**
 * D3.4a – facility/day S2 evidence audit. NO S1/S3 DB, HTTP, solver, or writes.
 * Never claims operational occupancy is complete: S2 Queue has no trusted end time.
 * Never sends patient names or free-text notes back to caller.
 */
import { createHash } from 'node:crypto';
import type { CatalogAuthorizationPort } from '../ports/catalog-authorization.port.js';
import type { JourneyFacilityDayRepository, JourneyFacilityDayState } from '../ports/journey-facility-day.repository.js';
import { CatalogError } from '../errors/catalog.error.js';

const OBJECT_ID = /^[0-9a-f]{24}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_REQUESTS = 12; // bound in D3.3 buildJourneyPreviewScenario

export function validJourneyServiceDate(raw: unknown): string {
  if (typeof raw !== 'string' || !DATE.test(raw) ||
      !Number.isFinite(Date.parse(`${raw}T00:00:00.000Z`)) ||
      new Date(`${raw}T00:00:00.000Z`).toISOString().slice(0, 10) !== raw) {
    throw new CatalogError('INVALID_QUERY', 'Ngày khám phải đúng YYYY-MM-DD');
  }
  return raw;
}
function byId<T extends { id: string }>(rows: readonly T[]): T[] {
  return [...rows].sort((a,b) => a.id.localeCompare(b.id));
}
function duplicates<T>(rows: readonly T[], pick: (item:T)=>string): boolean {
  const keys=rows.map(pick);
  return new Set(keys).size !== keys.length;
}
function consistentTimestamp(iso: string): boolean { return Number.isFinite(Date.parse(iso)); }

export function auditJourneyFacilityDay(
  state: JourneyFacilityDayState,
  requestedFacilityId: string,
  requestedDate: string,
  observedAt: string,
) {
  const issues=new Set<string>();
  const add=(issue:string)=>issues.add(issue);
  if (state.facilityId!==requestedFacilityId || !OBJECT_ID.test(state.facilityId) ||
      state.serviceDate!==requestedDate || state.facilityStatus!=='ACTIVE')
    add('S2_FACILITY_SCOPE_INVALID');
  if (state.timeZone!=='Asia/Ho_Chi_Minh') add('S2_TIMEZONE_UNSUPPORTED');
  if (!consistentTimestamp(observedAt)) add('S2_OBSERVATION_TIME_INVALID');
  if (duplicates(state.requests,r=>r.id) || duplicates(state.requests,r=>r.visitId)) add('DUPLICATE_JOURNEY_REQUEST');
  if (duplicates(state.visits,r=>r.id)) add('DUPLICATE_VISIT');
  if (duplicates(state.queues,r=>r.id)) add('DUPLICATE_QUEUE');
  if (duplicates(state.appointments,r=>r.id)) add('DUPLICATE_APPOINTMENT');
  if (duplicates(state.slots,r=>r.id)) add('DUPLICATE_SLOT');

  const pending=state.requests.filter(r=>r.status==='REQUESTED');
  if(pending.length===0)add('NO_PENDING_JOURNEY_REQUESTS');
  if(pending.length>MAX_REQUESTS)add('D33_BATCH_EXCEEDS_MAX_12');
  if(state.requests.some(r=>!OBJECT_ID.test(r.id) || !OBJECT_ID.test(r.visitId) ||
      r.serviceDate!==requestedDate || !Number.isSafeInteger(r.version) || r.version<0 ||
      !OBJECT_ID.test(r.primarySpecialtyId) || !r.requestedSpecialtyIds.includes(r.primarySpecialtyId)))
    add('JOURNEY_REQUEST_DATA_INCONSISTENT');
  const visitMap=new Map(state.visits.map(v=>[v.id,v] as const));
  const queueByVisit=new Map<string,number>();
  for(const q of state.queues) {
    queueByVisit.set(q.visitId,(queueByVisit.get(q.visitId)??0)+1);
    if(!visitMap.has(q.visitId)) add('QUEUE_VISIT_MISSING');
    if(!OBJECT_ID.test(q.doctorId)||!OBJECT_ID.test(q.roomId) ||
       !Number.isSafeInteger(q.version) || q.version<0) add('QUEUE_DATA_INCONSISTENT');
    if(q.status==='IN_SERVICE') {
      // Actual end time is not recorded in S2, so NEVER extrapolate from service duration.
      add('LIVE_QUEUE_HAS_UNKNOWN_END');
      if(!q.inServiceAt || !consistentTimestamp(q.inServiceAt)) add('LIVE_QUEUE_START_INVALID');
    }
    if(q.status==='CALLED')add('CALLED_QUEUE_HAS_UNKNOWN_START');
    if(q.active && !['WAITING','CALLED','IN_SERVICE'].includes(q.status))add('QUEUE_STATUS_FLAGS_INCONSISTENT');
  }
  for(const r of pending) {
    const v=visitMap.get(r.visitId);
    if(!v || v.serviceDate!==requestedDate || v.mode!=='IN_PERSON' ||
       v.specialtyId!==r.primarySpecialtyId || !OBJECT_ID.test(v.doctorId) ||
       !v.roomId || !OBJECT_ID.test(v.roomId)) add('JOURNEY_PRIMARY_VISIT_MISMATCH');
    if(!queueByVisit.has(r.visitId))add('JOURNEY_PRIMARY_QUEUE_MISSING');
    if(v && !['CLINICALLY_COMPLETED','CLOSED'].includes(v.status))
      add('PRIMARY_VISIT_NOT_COMPLETED_FOR_D33_PILOT');
  }
  const slotMap=new Map(state.slots.map(s=>[s.id,s] as const));
  for(const a of state.appointments) {
    const s=slotMap.get(a.slotId);
    if(!s || s.doctorId!==a.doctorId || s.startAt!==a.startAt ||
       s.endAt!==a.endAt || s.mode!=='IN_PERSON' || !s.roomId ||
       !consistentTimestamp(a.startAt) || !consistentTimestamp(a.endAt) ||
       Date.parse(a.startAt)>=Date.parse(a.endAt))add('APPOINTMENT_SLOT_INCONSISTENT');
  }
  // Deliberately NOT producing ResourceOccupancyEvidence {complete:true}.
  // A booked slot shows planned allocation, but not when an actual exam will end.
  add('S2_REALTIME_OCCUPANCY_NOT_YET_PROVEN');
  add('S1_PRACTITIONER_PROOF_NOT_INTEGRATED');
  add('S3_APPROVED_STEPS_NOT_INTEGRATED');
  const canonical={facilityId:state.facilityId,serviceDate:state.serviceDate,facilityStatus:state.facilityStatus,timeZone:state.timeZone,
    requests:byId(state.requests),visits:byId(state.visits),queues:byId(state.queues),
    appointments:byId(state.appointments),slots:byId(state.slots)};
  const sourceHash=createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
  return {
    schemaVersion:'shms.ai.journey-facility-day-evidence.v1',
    facilityId:state.facilityId, serviceDate:state.serviceDate,timeZone:state.timeZone,
    observedAt,sourceHash,
    counts:{journeyRequests:state.requests.length,pendingRequests:pending.length,
      visits:state.visits.length,queues:state.queues.length,
      appointments:state.appointments.length,slots:state.slots.length},
    // Only opaque ids of pending Journey visits, no patient PII or full clinical notes.
    pendingVisitIds:pending.map(r=>r.visitId).sort(),
    readiness:{readyForD33:false,readyForApply:false,
      facilityDayEnumerationComplete: ![...issues].some(i=>
        ['S2_FACILITY_SCOPE_INVALID','S2_TIMEZONE_UNSUPPORTED',
         'D33_BATCH_EXCEEDS_MAX_12','DUPLICATE_JOURNEY_REQUEST',
         'DUPLICATE_VISIT','DUPLICATE_QUEUE','DUPLICATE_APPOINTMENT',
         'DUPLICATE_SLOT','JOURNEY_REQUEST_DATA_INCONSISTENT',
         'QUEUE_VISIT_MISSING','QUEUE_DATA_INCONSISTENT',
         'JOURNEY_PRIMARY_QUEUE_MISSING','JOURNEY_PRIMARY_VISIT_MISMATCH',
         'APPOINTMENT_SLOT_INCONSISTENT'].includes(i)),
      occupancyComplete:false,blockers:[...issues].sort()},
  } as const;
}
export class GetJourneyFacilityDayEvidenceUseCase {
  constructor(
    private readonly authorization: CatalogAuthorizationPort,
    private readonly repository: JourneyFacilityDayRepository,
    private readonly clock: () => Date = () => new Date(),
  ) {}
  async execute(token: string, rawDate: unknown) {
    const actor=await this.authorization.authorize(token,'vis.visit.read');
    const date=validJourneyServiceDate(rawDate);
    const state=await this.repository.readFacilityDay(actor.facilityId,date);
    return auditJourneyFacilityDay(state,actor.facilityId,date,this.clock().toISOString());
  }
}
