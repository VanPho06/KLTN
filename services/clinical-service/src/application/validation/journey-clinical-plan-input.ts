import { ClinicalError } from '../errors/clinical.error.js';
import { checkApprovedJourneySteps, type ApprovedJourneyExamStep } from '../../domain/clinical-journey-plan.js';
import type { ApproveJourneyClinicalPlanCommand } from '../ports/journey-clinical-plan.repository.js';

function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
function exactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(value).every(k => keys.includes(k)) && keys.every(k => Object.hasOwn(value, k));
}
function invalid(): never {throw new ClinicalError('INVALID_INPUT','Kế hoạch khám bổ sung không hợp lệ');}

export function parseApproveJourneyClinicalPlan(body:unknown, key:unknown):ApproveJourneyClinicalPlanCommand {
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,120}$/.test(key)) invalid();
  if (!object(body) || !exactKeys(body, ['expectedVisitVersion','confirmed','steps']) ||
      body.confirmed !== true || !Number.isSafeInteger(body.expectedVisitVersion) ||
      (body.expectedVisitVersion as number) < 0 || (body.expectedVisitVersion as number) > 2147483646 ||
      !Array.isArray(body.steps) || body.steps.length < 1 || body.steps.length > 8) invalid();
  const steps: ApprovedJourneyExamStep[] = body.steps.map((raw:unknown) => {
    if (!object(raw) || !exactKeys(raw,['stepId','specialtyId','serviceCode','serviceType','durationMinutes','resultLagMinutes','dependsOn']) ||
       typeof raw.stepId !== 'string' || typeof raw.specialtyId !== 'string' || typeof raw.serviceCode !== 'string' ||
       raw.serviceType !== 'EXAM' || typeof raw.durationMinutes !== 'number' || raw.resultLagMinutes !== 0 ||
       !Array.isArray(raw.dependsOn) || !raw.dependsOn.every(x => typeof x === 'string')) invalid();
    return {stepId:raw.stepId,specialtyId:raw.specialtyId,serviceCode:raw.serviceCode,
      serviceType:'EXAM',durationMinutes:raw.durationMinutes,resultLagMinutes:0,dependsOn:[...raw.dependsOn]};
  });
  if (checkApprovedJourneySteps(steps).length) invalid();
  return {expectedVisitVersion:body.expectedVisitVersion as number,idempotencyKey:key,steps};
}
