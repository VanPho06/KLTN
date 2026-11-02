/**
 * D3.4b.1: READ-ONLY S1 practitioner evidence for a D2 Visit snapshot.
 * S1 approves identity/specialty; it does NOT approve clinical orders.
 * Uses existing D2 snapshot and existing HttpPractitionerDirectory adapter.
 * NEVER removes S2 Occupancy or S3 Clinical blockers.
 */
import type { CatalogAuthorizationPort } from '../ports/catalog-authorization.port.js';
import type { JourneyPractitionerProofPort } from '../ports/journey-practitioner-proof.port.js';
import type { GetJourneyOperationalSnapshotUseCase } from './get-journey-operational-snapshot.use-case.js';
import { parseJourneyVisitId } from './journey-request.use-cases.js';
import { CatalogError } from '../errors/catalog.error.js';

const OBJECT_ID = /^[a-f0-9]{24}$/;
const SHA256 = /^[a-f0-9]{64}$/;
const MAX_PAIRS = 24; // bound IAM calls; fail closed, never truncate

type Pair = { doctorId: string; specialtyId: string };
export interface JourneyPractitionerEvidence {
  practitionerId: string;
  facilityId: string;
  specialtyIds: string[];
  staffVersion: number;
  source: 'S1';
  verifiedAt: string;
  eligibilityConfirmed: true;
}

function uniquePairs(resources: readonly Pair[]): Pair[] {
  const entries = new Map<string, Pair>();
  for (const r of resources) {
    if (!OBJECT_ID.test(r.doctorId) || !OBJECT_ID.test(r.specialtyId))
      throw new CatalogError('INVALID_REFERENCE', 'Dữ liệu bác sĩ/chuyên khoa S2 không hợp lệ');
    entries.set(`${r.doctorId}:${r.specialtyId}`, {doctorId:r.doctorId, specialtyId:r.specialtyId});
  }
  return [...entries.values()].sort((a,b) =>
    a.doctorId.localeCompare(b.doctorId) || a.specialtyId.localeCompare(b.specialtyId));
}

export class GetJourneyPractitionerProofUseCase {
  constructor(
    private readonly authorization: CatalogAuthorizationPort,
    private readonly snapshot: Pick<GetJourneyOperationalSnapshotUseCase, 'execute'>,
    private readonly practitioners: JourneyPractitionerProofPort,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async execute(token: string, rawVisitId: unknown) {
    const visitId = parseJourneyVisitId(rawVisitId);
    const actor = await this.authorization.authorize(token, 'vis.visit.read');
    // D2 owns its own authorization as well; never bypass an existing Use Case.
    const s2 = await this.snapshot.execute(token, visitId);
    if (s2.facilityId !== actor.facilityId || s2.request.visitId !== visitId ||
        !SHA256.test(s2.sourceHash) || s2.timeZone !== 'Asia/Ho_Chi_Minh')
      throw new CatalogError('INVALID_REFERENCE', 'Journey Snapshot không khớp phạm vi cơ sở/lượt khám');

    const pairs = uniquePairs(s2.resources);
    const observedAt = this.clock().toISOString();
    if (pairs.length === 0 || pairs.length > MAX_PAIRS) {
      return {
        schemaVersion: 'shms.ai.journey-practitioner-proof.v1',
        facilityId: actor.facilityId, visitId, observedAt, s2SourceHash:s2.sourceHash,
        practitioners: [] as JourneyPractitionerEvidence[],
        readiness: {practitionerProofComplete:false, readyForD33:false, readyForApply:false,
          blockers: [pairs.length===0 ? 'S2_NO_CANDIDATE_PRACTITIONER':'S1_PROOF_BATCH_TOO_LARGE',
            'S3_APPROVED_STEPS_NOT_INTEGRATED','S2_REALTIME_OCCUPANCY_NOT_YET_PROVEN']},
      };
    }

    const proofs = new Map<string, JourneyPractitionerEvidence>();
    // Sequential; no Promise.all fan-out against IAM. A failed CHECK blocks ALL proofs.
    for (const pair of pairs) {
      let proof;
      try {
        proof = await this.practitioners.checkJourney(token, actor, pair.doctorId, pair.specialtyId);
      } catch (error: unknown) {
        // Auth failures must propagate; other S1 failures are NOT silently accepted.
        if (error instanceof CatalogError &&
           ['AUTHENTICATION_REQUIRED','INVALID_ACCESS_TOKEN','ACCESS_TOKEN_EXPIRED','FORBIDDEN'].includes(error.code)) throw error;
        return {
          schemaVersion: 'shms.ai.journey-practitioner-proof.v1',
          facilityId:actor.facilityId, visitId, observedAt, s2SourceHash:s2.sourceHash,
          practitioners: [] as JourneyPractitionerEvidence[],
          readiness:{practitionerProofComplete:false,readyForD33:false,readyForApply:false,
            blockers:['S1_PRACTITIONER_NOT_VERIFIED','S3_APPROVED_STEPS_NOT_INTEGRATED',
              'S2_REALTIME_OCCUPANCY_NOT_YET_PROVEN']},
        };
      }
      if (proof.practitionerId !== pair.doctorId ||
          !Array.isArray(proof.specialtyIds) || !proof.specialtyIds.includes(pair.specialtyId) ||
          !Number.isSafeInteger(proof.staffVersion) || proof.staffVersion < 0 ||
          proof.specialtyIds.some(id=>!OBJECT_ID.test(id)))
        throw new CatalogError('IAM_UNAVAILABLE', 'S1 trả bằng chứng bác sĩ không hợp lệ');
      const previous = proofs.get(pair.doctorId);
      if (previous && (previous.staffVersion !== proof.staffVersion ||
          JSON.stringify([...previous.specialtyIds].sort()) !== JSON.stringify([...proof.specialtyIds].sort())))
        throw new CatalogError('IAM_UNAVAILABLE', 'Phiên bản bác sĩ S1 không nhất quán');
      proofs.set(pair.doctorId, {
        practitionerId: pair.doctorId, facilityId: actor.facilityId,
        specialtyIds: [...proof.specialtyIds].sort(), staffVersion: proof.staffVersion,
        source: 'S1', verifiedAt: observedAt, eligibilityConfirmed: true,
      });
    }
    return {
      schemaVersion: 'shms.ai.journey-practitioner-proof.v1',
      facilityId:actor.facilityId, visitId, observedAt, s2SourceHash:s2.sourceHash,
      practitioners: [...proofs.values()].sort((a,b)=>a.practitionerId.localeCompare(b.practitionerId)),
      readiness:{practitionerProofComplete:true,readyForD33:false,readyForApply:false,
        blockers:['S3_APPROVED_STEPS_NOT_INTEGRATED','S2_REALTIME_OCCUPANCY_NOT_YET_PROVEN']},
    };
  }
}
