import type { ClinicalContextPort } from '../ports/clinical-context.port.js';
import type { JourneyClinicalPlanRepository } from '../ports/journey-clinical-plan.repository.js';
import { ClinicalError } from '../errors/clinical.error.js';
import { id, object } from '../validation/clinical-input.js';
import { parseApproveJourneyClinicalPlan } from '../validation/journey-clinical-plan-input.js';

/** S3 only: confirmation by the physician assigned to the original Visit.
 * Does not issue a diagnostic order, create Visit/Queue, or grant S2 read permissions.
 */
export class JourneyClinicalPlanUseCases {
  constructor(private readonly contexts: ClinicalContextPort,
              private readonly plans: JourneyClinicalPlanRepository) {}

  async approve(token:string, rawVisitId:unknown, body:unknown, query:unknown, key:unknown) {
    object(query, []);
    const visitId=id(rawVisitId);
    const command=parseApproveJourneyClinicalPlan(body,key);
    const c=await this.contexts.resolve(token,visitId,'SIGN');
    if (c.visit.status!=='IN_EXAMINATION')
      throw new ClinicalError('INVALID_VISIT_STATE','Chỉ bác sĩ đang khám được xác nhận kế hoạch bổ sung');
    if (c.visit.version!==command.expectedVisitVersion)
      throw new ClinicalError('VERSION_CONFLICT','Visit đã thay đổi; đọc lại trước khi xác nhận');
    return this.plans.approve(c,command);
  }

  async read(token:string, rawVisitId:unknown, query:unknown) {
    object(query, []);
    const c=await this.contexts.resolve(token,id(rawVisitId),'READ');
    const plan=await this.plans.find(c);
    if (!plan) return {status:'NOT_CONFIRMED' as const, plan:null};
    return {status:'APPROVED' as const,plan};
  }
}
