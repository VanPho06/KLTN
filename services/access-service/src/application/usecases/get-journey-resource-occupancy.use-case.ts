import type { CatalogAuthorizationPort } from '../ports/catalog-authorization.port.js';
import type { JourneyResourceOccupancyRepository } from '../ports/journey-resource-occupancy.repository.js';
import type { GetJourneyOperationalSnapshotUseCase } from './get-journey-operational-snapshot.use-case.js';
import { buildJourneyResourceOccupancy } from '../../domain/journey/journey-resource-occupancy.policy.js';
import { parseJourneyVisitId } from './journey-request.use-cases.js';
import { CatalogError } from '../errors/catalog.error.js';

/** Read-only; no cross-service DB access, no S3 impersonation, no booking and no AI invocation. */
export class GetJourneyResourceOccupancyUseCase {
  constructor(
    private readonly authorization: CatalogAuthorizationPort,
    private readonly snapshot: Pick<GetJourneyOperationalSnapshotUseCase,'execute'>,
    private readonly repository: JourneyResourceOccupancyRepository,
    private readonly clock:()=>Date=()=>new Date(),
  ){}
  async execute(token:string,rawVisitId:unknown){
    const visitId=parseJourneyVisitId(rawVisitId);
    const actor=await this.authorization.authorize(token,'vis.visit.read');
    const s2=await this.snapshot.execute(token,visitId);
    if(s2.facilityId!==actor.facilityId||s2.request.visitId!==visitId||
       s2.timeZone!=='Asia/Ho_Chi_Minh'||
       s2.schemaVersion!=='shms.ai.journey-operational-snapshot.v2-s2-only')
      throw new CatalogError('INVALID_REFERENCE','S2 Journey Snapshot không khớp');
    const additional=new Set(s2.steps.filter(step=>step.kind==='ADDITIONAL').map(step=>step.specialtyId));
    const candidates=s2.resources.filter(r=>additional.has(r.specialtyId)).map(r=>({
      scheduleId:r.scheduleId,scheduleVersion:r.scheduleVersion,specialtyId:r.specialtyId,
      doctorId:r.doctorId,roomId:r.roomId,roomVersion:r.roomVersion,
      windows:r.windows.map(w=>({startMinute:w.startMinute,endMinute:w.endMinute})),
    }));
    const now=this.clock().toISOString();
    const rows=await this.repository.readDay(actor.facilityId,s2.serviceDate,candidates,{visitId,now});
    const proof=buildJourneyResourceOccupancy({
      facilityId:actor.facilityId,serviceDate:s2.serviceDate,capturedAt:now,now,
      schedules:candidates,...rows,
    });
    return {
      schemaVersion:'shms.ai.journey-occupancy-proof.v1',facilityId:actor.facilityId,
      visitId,serviceDate:s2.serviceDate,s2SourceHash:s2.sourceHash,observedAt:now,
      ...proof,
      ...(rows.patientAvailability?{patientAvailability:rows.patientAvailability}:{}),
    };
  }
}
