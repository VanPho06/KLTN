/** All calls go through the authenticated API Gateway; no raw access token in UI. */
import { authenticatedGateway } from '../lib/auth.api';
import axios from 'axios';
import type { JourneyRequest } from './journey-request-api';

export interface JourneySnapshot {
  facilityId: string; serviceDate: string; sourceHash: string;
  request: {visitId:string;status:string;primarySpecialtyId:string};
  primaryVisit: {status:string;version:number;checkedInAt:string|null};
  steps: Array<{specialtyId:string;specialtyName:string;kind:'PRIMARY'|'ADDITIONAL';
    serviceChoices: Array<{serviceId:string;durationMinutes:number}>}>;
  resources: Array<{scheduleId:string;specialtyId:string;doctorId:string;roomId:string;windows:Array<{startMinute:number;endMinute:number}>}>;
}
export interface ApprovedStep {
  stepId:string;specialtyId:string;serviceCode:string;serviceType:'EXAM';
  durationMinutes:number;resultLagMinutes:0;dependsOn:string[];
}
export interface ClinicalPlan {
  status:'APPROVED';plan:{visitId:string;clinicalVersion:number;status:'APPROVED';
    confirmedAt:string;steps:ApprovedStep[]};
}
export interface PlanRead {status:'NOT_CONFIRMED'|'APPROVED';plan:ClinicalPlan['plan']|null}
export interface JourneyComparisonMetrics {
  patients:number; steps:number; constraintViolations:number; totalJourneyMinutes:number;
  meanJourneyMinutes:number; totalNonServiceMinutes:number; meanInitialWaitMinutes:number;
  maxInitialWaitMinutes:number; maxJourneyMinutes:number; makespanMinute:number; spanMinutes:number; objectiveValue:number;
}
export interface JourneyComparison {
  schemaVersion:string; scenarioSha256:string; comparable:boolean; cpSatStatus:string; fcfsStatus:string;
  cpSatRuntimeSeconds:number; fcfsRuntimeSeconds:number; cpSat:JourneyComparisonMetrics|null; fcfs:JourneyComparisonMetrics|null;
  bestObjectiveBound:number|null; relativeGapPercent:number|null; totalJourneyReductionPercent:number|null;
  reason:string|null; objectiveDefinition:string; baselinePolicy:string; noWrites:true;
}
export interface JourneyAiPreview {
  comparison?:JourneyComparison;
  scope?:'SINGLE_VISIT_REMAINING_EXAM_STEPS'|'MULTI_VISIT_READ_ONLY';
  visitIds?:string[];patientCount?:number;
  status:string; visitId:string; serviceDate:string; previewOnly:true; readyForApply:false;
  scenarioId:string; note:string;
  schedule: Array<{patientId?:string;stepId:string;serviceCode:string;startMinute:number;endMinute:number;
    resourceIds?:string[];resourceId?:string}>;
  patientMetrics: Array<{journeyMinutes:number;initialWaitMinutes:number;finishMinute:number;
    nonServiceMinutes:number}>;
}
const root = (id:string) => `/access/journeys/visits/${encodeURIComponent(id)}`;
const clinicalRoot = (id:string) => `/clinical/visits/${encodeURIComponent(id)}`;

export interface AiPreparedProposal {
  proposalId:string|null;expiresAt:string|null;proposalStatus:string;preview:JourneyAiPreview;
}
export interface AiProposalStatus {
  id:string;primaryVisitId:string;status:'PROPOSED'|'APPLIED'|'EXPIRED';expiresAt:string;
  steps:Array<{stepId:string;startAt:string;endAt:string;slotId:string;doctorId:string;roomId:string}>;
}
export interface AiExecution {
  status:'NOT_APPLIED'|'APPLIED'|'COMPLETED';primaryVisitId:string;
  steps:Array<{stepId:string;appointmentId:string;slotId:string;appointmentStatus:string;
    visitId:string;visitStatus:string|null;queueStatus:string|null;startAt?:string;endAt?:string;checkedInAt?:string|null;attention?:string[]}>;
  observedAt?:string;
}
export interface AiApplyResult {
  data:{status:'APPLIED';executionId:string;primaryVisitId:string;
    appointments:Array<{stepId:string;appointmentId:string;slotId:string;status:'CONFIRMED'}>};
  replayed:boolean;
}
export const journeyAiApi = {
  async snapshot(id:string):Promise<JourneySnapshot> {
    const response=await authenticatedGateway.get<{data:JourneySnapshot}>(`${root(id)}/snapshot`);
    return response.data.data;
  },
  async request(id:string):Promise<JourneyRequest> {
    const response=await authenticatedGateway.get<{data:JourneyRequest}>(`${root(id)}/request`);
    return response.data.data;
  },
  async readPlan(id:string):Promise<PlanRead> {
    try {
      const response=await authenticatedGateway.get<{data:PlanRead}>(`${clinicalRoot(id)}/journey/clinical-plan`);
      return response.data.data;
    }catch(error){
      // Scheduling staff may not read physician-only S3 plan; only S2 VERIFIED proof permits this display fallback.
      if(!axios.isAxiosError(error)||error.response?.status!==403)throw error;
      // Before Apply: trust VERIFIED S2 clinical proof; after Apply: trust committed S2 execution.
      let approved=false;
      try{
        const proof=await this.clinicalProof(id);
        approved=proof.status==='VERIFIED'&&proof.blockers.length===0;
      }catch{/* The proof might reject a request already transitioned to APPLIED. */}
      if(!approved){
        const execution=await this.execution(id);
        approved=execution.status==='APPLIED'||execution.status==='COMPLETED';
      }
      if(!approved)throw error;
      return {status:'APPROVED',plan:null};
    }
  },
  async approvePlan(id:string,version:number,steps:ApprovedStep[],key:string):Promise<PlanRead> {
    const response=await authenticatedGateway.post<{data:ClinicalPlan['plan']}>(
      `${clinicalRoot(id)}/journey/clinical-plan/approve`,
      {expectedVisitVersion:version,confirmed:true,steps},
      {headers:{'Idempotency-Key':key}},
    );
    return {status:'APPROVED',plan:response.data.data};
  },
  async clinicalProof(id:string):Promise<{status:string;blockers:string[];stepCount?:number}> {
    const response=await authenticatedGateway.get<{data:{status:string;blockers:string[];stepCount?:number}}>(`${root(id)}/clinical-proof`);
    return response.data.data;
  },
  async occupancy(id:string):Promise<{status:string;blockers:string[];occupancyComplete:boolean}> {
    const response=await authenticatedGateway.get<{data:{status:string;blockers:string[];occupancyComplete:boolean}}>(`${root(id)}/occupancy/evidence`);
    return response.data.data;
  },
  async prepare(id:string):Promise<AiPreparedProposal> {
    const response=await authenticatedGateway.post<{data:AiPreparedProposal}>(`${root(id)}/ai-proposals`,{});
    return response.data.data;
  },
  async latest(id:string):Promise<AiProposalStatus|null> {
    const response=await authenticatedGateway.get<{data:AiProposalStatus|null}>(`${root(id)}/ai-proposals/latest`);
    return response.data.data;
  },
  async execution(id:string):Promise<AiExecution> {
    const response=await authenticatedGateway.get<{data:AiExecution}>(`${root(id)}/ai-execution`);
    return response.data.data;
  },
  async apply(id:string,proposalId:string,key:string):Promise<AiApplyResult> {
    const response=await authenticatedGateway.post<AiApplyResult>(
      `${root(id)}/ai-proposals/${encodeURIComponent(proposalId)}/apply`,{},
      {headers:{'Idempotency-Key':key}});
    return response.data;
  },
  async batchPreview(id:string):Promise<JourneyAiPreview> {
    const response=await authenticatedGateway.post<{data:JourneyAiPreview}>(`${root(id)}/ai-batch-preview`,{});
    return response.data.data;
  },
  async preview(id:string):Promise<JourneyAiPreview> {
    const response=await authenticatedGateway.post<{data:JourneyAiPreview}>(`${root(id)}/ai-preview`,{});
    return response.data.data;
  },
};
