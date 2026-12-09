/** Pilot Journey Apply orchestration; all booking mutations live in S2 transaction. */
import type { CatalogAuthorizationPort, CatalogActor } from '../ports/catalog-authorization.port.js';
import type { BookingPatientDirectory, BookingPatient } from '../ports/appointment.repository.js';
import type { PractitionerDirectory, PractitionerView } from '../ports/doctor-schedule.repository.js';
import { CatalogError } from '../errors/catalog.error.js';
import { parseJourneyVisitId } from './journey-request.use-cases.js';
import { UUID_V4, type ApplyStep } from '../../domain/journey/journey-apply.policy.js';
import { JOURNEY_APPLY_PERMISSION, sameJourneyApplyActor } from '../../domain/journey/journey-apply-authorization.policy.js';
import type { RunJourneyAiPilotPreviewUseCase } from './run-journey-ai-pilot-preview.use-case.js';

export interface JourneyPreviewForApply {
  visitId: string; facilityId: string; serviceDate: string; scenarioId: string;
  status: string; previewOnly: true; schedule: unknown[];
  patientMetrics: unknown[]; provenance: unknown;
}
export interface JourneyApplyProposal {
  id: string; facilityId: string; primaryVisitId: string; patientId: string;
  planId: string; clinicalVersion: number; evidenceEventId: string;
  serviceDate: string; scenarioId: string; status: 'PROPOSED'|'APPLIED'|'EXPIRED';
  generatedAt: string; expiresAt: string; appliedAt: string|null;
  steps: ApplyStep[];
}
export interface JourneyAiApplyRepository {
  assertApplyScope(actor: CatalogActor, visitId: string): Promise<void>;
  prepare(actor: CatalogActor, preview: JourneyPreviewForApply): Promise<JourneyApplyProposal>;
  load(actor: CatalogActor, visitId: string, proposalId: string): Promise<JourneyApplyProposal>;
  apply(actor: CatalogActor, proposal: JourneyApplyProposal, key: string, patient: BookingPatient,
    doctors: Map<string, PractitionerView>, correlationId: string): Promise<{data:unknown;replayed:boolean}>;
  replay(actor: CatalogActor, key: string, visitId: string, proposalId: string): Promise<{data:unknown;replayed:boolean}|null>;
  execution(actor: CatalogActor, visitId: string): Promise<unknown>;
  latest(actor: CatalogActor, visitId: string): Promise<JourneyApplyProposal|null>;
}
export class JourneyAiApplyUseCase {
  constructor(private readonly auth: CatalogAuthorizationPort,
    private readonly preview: Pick<RunJourneyAiPilotPreviewUseCase,'execute'>,
    private readonly patients: BookingPatientDirectory,
    private readonly doctors: PractitionerDirectory,
    private readonly repo: JourneyAiApplyRepository) {}
  private enabled() {
    if(process.env.SHMS_JOURNEY_AI_WEB_ENABLED!=='1'||process.env.NODE_ENV==='production')
      throw new CatalogError('FORBIDDEN','AI Journey Apply chỉ được bật trong pilot local');
  }
  private async actor(token:string, write=false) {
    this.enabled();
    const actor=await this.auth.authorize(token,'vis.visit.read');
    if(write){const extra=await this.auth.authorize(token,JOURNEY_APPLY_PERMISSION);
      if(!sameJourneyApplyActor(actor,extra))
        throw new CatalogError('FORBIDDEN','Chỉ bác sĩ hoặc lễ tân có quyền xác nhận hành trình AI');}
    return actor;
  }
  async create(token:string, visit:unknown) {
    const visitId=parseJourneyVisitId(visit), actor=await this.actor(token);
    // Compiler and S3 physician proof are re-run server-side; no client scenario.
    const result=await this.preview.execute(token,visitId);
    if(result.status!=='OPTIMAL'&&result.status!=='FEASIBLE')
      return {proposalId:null,expiresAt:null,proposalStatus:'NO_PROPOSAL' as const,preview:result};
    const proposal=await this.repo.prepare(actor,result as JourneyPreviewForApply);
    return {proposalId:proposal.id,expiresAt:proposal.expiresAt,proposalStatus:proposal.status,preview:result};
  }
  async apply(token:string, visit:unknown, rawProposal:unknown, key:unknown, correlationId:string) {
    const visitId=parseJourneyVisitId(visit), actor=await this.actor(token,true);
    const proposalId=parseJourneyVisitId(rawProposal);
    if(typeof key!=='string'||!UUID_V4.test(key))throw new CatalogError('INVALID_INPUT','Yêu cầu Idempotency-Key UUIDv4');
    const idempotencyKey=key.toLowerCase();
    await this.repo.assertApplyScope(actor,visitId);
    const replay=await this.repo.replay(actor,idempotencyKey,visitId,proposalId);
    if(replay)return replay;
    const proposal=await this.repo.load(actor,visitId,proposalId);
    if(proposal.status!=='PROPOSED'||Date.parse(proposal.expiresAt)<=Date.now())
      throw new CatalogError('VERSION_CONFLICT','Đề xuất đã hết hạn hoặc đã được áp dụng; cần tính lại');
    const patient=await this.patients.check(token,actor,proposal.patientId,JOURNEY_APPLY_PERMISSION);
    const proofs=new Map<string,PractitionerView>();
    for(const step of proposal.steps){
      const doctor=await this.doctors.check(token,actor,JOURNEY_APPLY_PERMISSION,step.doctorId,step.specialtyId);
      proofs.set(`${step.doctorId}:${step.specialtyId}`,doctor);
    }
    return this.repo.apply(actor,proposal,idempotencyKey,patient,proofs,correlationId);
  }
  async latest(token:string, visit:unknown) {
    const actor=await this.actor(token);
    const proposal=await this.repo.latest(actor,parseJourneyVisitId(visit));
    if(!proposal)return null;
    // Booking idempotency keys and patient identifiers remain server-side only.
    return {id:proposal.id,primaryVisitId:proposal.primaryVisitId,status:proposal.status,
      expiresAt:proposal.expiresAt,steps:proposal.steps.map(s=>({stepId:s.stepId,
        slotId:s.slotId,doctorId:s.doctorId,roomId:s.roomId,startAt:s.startAt,endAt:s.endAt}))};
  }
  async readExecution(token:string, visit:unknown) {
    const actor=await this.actor(token);
    return this.repo.execution(actor,parseJourneyVisitId(visit));
  }
}
