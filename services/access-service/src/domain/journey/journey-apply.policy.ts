/** Pure, fail-closed validation. No database, API, or clock I/O. */
export interface ApplyStep {
  stepId: string;
  serviceCode: string;
  serviceId: string;
  specialtyId: string;
  slotId: string;
  slotVersion: number;
  scheduleId: string;
  scheduleVersion: number;
  doctorId: string;
  roomId: string;
  startAt: string;
  endAt: string;
  durationMinutes: number;
  dependsOn: string[];
  bookingKey: string;
}
export const OBJECT_ID = /^[a-f0-9]{24}$/;
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function journeyApplyBlockers(steps: readonly ApplyStep[], now: number, day: string): string[] {
  const errors = new Set<string>();
  if (!Number.isFinite(now) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) errors.add('INVALID_CLOCK_OR_DAY');
  if (!steps.length || steps.length > 8) errors.add('INVALID_STEP_COUNT');
  const ids = new Set<string>(), slots = new Set<string>();
  const byId = new Map(steps.map(s => [s.stepId, s]));
  for (const s of steps) {
    if (!/^[A-Za-z0-9_.:-]{1,64}$/.test(s.stepId) || ids.has(s.stepId)) errors.add('DUPLICATE_OR_INVALID_STEP');
    ids.add(s.stepId);
    if (slots.has(s.slotId)) errors.add('DUPLICATE_SLOT');
    slots.add(s.slotId);
    if (![s.serviceId,s.specialtyId,s.slotId,s.scheduleId,s.doctorId,s.roomId].every(x => OBJECT_ID.test(x))) errors.add('INVALID_RESOURCE_ID');
    if (![s.slotVersion,s.scheduleVersion].every(n => Number.isSafeInteger(n) && n >= 0)) errors.add('INVALID_RESOURCE_VERSION');
    const start = Date.parse(s.startAt), end = Date.parse(s.endAt);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start <= now ||
      end - start !== s.durationMinutes * 60000 || s.durationMinutes < 1 ||
      new Date(start + 7*3600000).toISOString().slice(0,10) !== day) errors.add('INVALID_SLOT_TIME');
    if (!UUID_V4.test(s.bookingKey)) errors.add('INVALID_STEP_BOOKING_KEY');
    if (!Array.isArray(s.dependsOn) || new Set(s.dependsOn).size !== s.dependsOn.length) errors.add('INVALID_DEPENDENCY');
  }
  const colors = new Map<string, number>();
  const visit = (id: string): boolean => {
    const state=colors.get(id);
    if (state === 1) return false;
    if (state === 2) return true;
    const step=byId.get(id);
    if (!step) return false;
    colors.set(id,1);
    for (const dep of step.dependsOn) {
      if (!visit(dep)) return false;
      const before=byId.get(dep)!;
      if (Date.parse(before.endAt)>Date.parse(step.startAt)) errors.add('DEPENDENCY_TIME_CONFLICT');
    }
    colors.set(id,2);return true;
  };
  for(const s of steps) if (!visit(s.stepId)) errors.add('DEPENDENCY_CYCLE_OR_MISSING');
  for(let i=0;i<steps.length;i++)for(let j=i+1;j<steps.length;j++){
    const a=steps[i]!,b=steps[j]!;
    const overlap=Date.parse(a.startAt)<Date.parse(b.endAt) && Date.parse(b.startAt)<Date.parse(a.endAt);
    // A patient cannot attend two exams at once; also reject reused physical resources.
    if (overlap) errors.add('PATIENT_OR_RESOURCE_OVERLAP');
  }
  return [...errors].sort();
}
