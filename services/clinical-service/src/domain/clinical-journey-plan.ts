/** Structured clinical confirmation for outstanding EXAM steps.
 * No persistence, HTTP, IAM or S2 imports in the domain model.
 */
export interface ApprovedJourneyExamStep {
  stepId: string;
  specialtyId: string;
  serviceCode: string;
  serviceType: 'EXAM';
  durationMinutes: number;
  resultLagMinutes: 0;
  dependsOn: string[];
}

export interface ApprovedJourneyPlan {
  visitId: string;
  facilityId: string;
  clinicalVersion: number;
  source: 'S3';
  status: 'APPROVED';
  confirmedAt: string;
  observedAt: string;
  steps: ApprovedJourneyExamStep[];
}

const objectId = /^[a-f0-9]{24}$/;
const stepToken = /^[A-Za-z0-9_.:-]{1,64}$/;
const serviceCode = /^[A-Z0-9][A-Z0-9_-]{0,39}$/;

export function checkApprovedJourneySteps(steps: readonly ApprovedJourneyExamStep[]): string[] {
  const problems: string[] = [];
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > 8) return ['INVALID_STEP_COUNT'];
  const ids = new Set<string>();
  for (const step of steps) {
    if (!step || typeof step !== 'object') { problems.push('INVALID_STEP_FIELDS'); continue; }
    if (!stepToken.test(step.stepId) || ids.has(step.stepId)) problems.push('INVALID_OR_DUPLICATE_STEP_ID');
    ids.add(step.stepId);
    if (!objectId.test(step.specialtyId) || !serviceCode.test(step.serviceCode) || step.serviceType !== 'EXAM' ||
        !Number.isSafeInteger(step.durationMinutes) || step.durationMinutes < 1 || step.durationMinutes > 240 ||
        step.resultLagMinutes !== 0 || !Array.isArray(step.dependsOn) || step.dependsOn.length > 7 ||
        !step.dependsOn.every((d:unknown) => typeof d === 'string' && stepToken.test(d))) problems.push('INVALID_STEP_FIELDS');
  }
  const byId = new Map(steps.map(s => [s.stepId, s] as const));
  const colors = new Map<string,number>();
  const visit=(key:string): boolean => {
    if (colors.get(key)===1) return false;
    if (colors.get(key)===2) return true;
    const step=byId.get(key);
    if (!step) return false;
    colors.set(key,1);
    for (const dep of step.dependsOn) if (!byId.has(dep) || !visit(dep)) return false;
    colors.set(key,2);
    return true;
  };
  if (steps.some(s => !visit(s.stepId))) problems.push('INVALID_OR_CYCLIC_DEPENDENCY');
  return [...new Set(problems)];
}
