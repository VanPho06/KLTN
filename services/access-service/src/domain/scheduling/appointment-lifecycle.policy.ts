/** SHMS_APPOINTMENT_LIFECYCLE_V1 — staff-only late appointment handling. */
export type AppointmentLifecycleSnapshot = { status: string; checkedInAt: Date | null; startAt: Date; endAt: Date };
function validDate(value: unknown): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}
export function canStaffModifyAppointment(a: AppointmentLifecycleSnapshot): boolean {
  return a.status === 'CONFIRMED' && a.checkedInAt === null && validDate(a.startAt) && validDate(a.endAt) && a.startAt < a.endAt;
}
/** Configurable grace period; invalid config fails closed, never silently shortens the wait. */
export function readNoShowGraceMinutes(raw: string | undefined): number {
  if (raw === undefined) return 30;
  if (!/^[0-9]{1,4}$/.test(raw)) throw new Error('INVALID_S2_APPOINTMENT_NO_SHOW_GRACE_MINUTES');
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 1440) throw new Error('INVALID_S2_APPOINTMENT_NO_SHOW_GRACE_MINUTES');
  return n;
}
export function noShowEligibleAt(startAt: Date, graceMinutes: number): Date {
  if (!validDate(startAt) || !Number.isInteger(graceMinutes) || graceMinutes < 1 || graceMinutes > 1440) throw new Error('INVALID_NO_SHOW_WINDOW');
  const result = new Date(startAt.getTime() + graceMinutes * 60000);
  if (!validDate(result)) throw new Error('INVALID_NO_SHOW_WINDOW');
  return result;
}
export function canMarkNoShow(a: AppointmentLifecycleSnapshot, now: Date, graceMinutes: number): boolean {
  return canStaffModifyAppointment(a) && validDate(now) && now >= noShowEligibleAt(a.startAt, graceMinutes);
}
/** Only used for a validated OPEN/FULL slot. A started slot with outstanding historical
 * reservations stays OPEN (but all booking paths still reject startAt <= now).
 * Closing it while other patients can still check in would break S2 reception. */
export function slotAfterRelease(startAt: Date, now: Date, remaining: number): 'OPEN' | 'CLOSED' {
  if (!validDate(startAt) || !validDate(now) || !Number.isInteger(remaining) || remaining < 0 || remaining > 19) throw new Error('INVALID_SLOT_RELEASE');
  return startAt <= now && remaining === 0 ? 'CLOSED' : 'OPEN';
}
