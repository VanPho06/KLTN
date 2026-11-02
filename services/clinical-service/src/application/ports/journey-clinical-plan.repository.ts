import type { ClinicalContext } from './clinical-context.port.js';
import type { ApprovedJourneyExamStep, ApprovedJourneyPlan } from '../../domain/clinical-journey-plan.js';

export interface ApproveJourneyClinicalPlanCommand {
  expectedVisitVersion: number;
  idempotencyKey: string;
  steps: ApprovedJourneyExamStep[];
}
export interface JourneyClinicalPlanRepository {
  approve(context: ClinicalContext, command: ApproveJourneyClinicalPlanCommand): Promise<{
    plan: ApprovedJourneyPlan; replayed: boolean;
  }>;
  find(context: ClinicalContext): Promise<ApprovedJourneyPlan | null>;
}
