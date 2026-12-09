/** The new permission grants a narrow action, not general booking authority. */
export const JOURNEY_APPLY_PERMISSION = 'apt.journey.apply' as const;
export interface JourneyApplyActor {
  accountId: string; staffId: string; facilityId: string; jobType?: string;
}
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value);
export function isJourneyApplyJob(job: unknown): job is 'DOCTOR' | 'RECEPTIONIST' {
  return job === 'DOCTOR' || job === 'RECEPTIONIST';
}
/** S1 must return the same authenticated actor for both permissions. Fail closed on missing jobType. */
export function sameJourneyApplyActor(a: JourneyApplyActor, b: JourneyApplyActor): boolean {
  return [a.accountId,a.staffId,a.facilityId].every(validId) &&
    a.accountId === b.accountId && a.staffId === b.staffId && a.facilityId === b.facilityId &&
    isJourneyApplyJob(a.jobType) && a.jobType === b.jobType;
}
/** Only an in-person primary Visit in the actor's own facility is eligible for the scope check.
 * Workflow status, clinical proof, slots and booking constraints are checked separately by Apply.
 * Scope is checked before replay and again under the S2 facility guard before writing.
 */
export function canApplyJourneyForVisit(actor: JourneyApplyActor, visit: {
  facilityId: string; doctorId: string; mode: string;
} | null): boolean {
  return !!visit && [actor.accountId,actor.staffId,actor.facilityId,visit.facilityId,visit.doctorId].every(validId) &&
    visit.facilityId === actor.facilityId && visit.mode === 'IN_PERSON' &&
    (actor.jobType === 'RECEPTIONIST' || (actor.jobType === 'DOCTOR' && actor.staffId === visit.doctorId));
}
