/** SHMS_APPOINTMENT_LIFECYCLE_V1 — UI hints only; S2 rechecks inside transaction. */
export type AppointmentLifecycleAction = 'cancel' | 'reschedule' | 'no-show';
type Snapshot = { status: string; checkedInAt: string | null; startAt: string; endAt: string; noShowEligibleAt?: string };
export function canModifyAppointment(a: Snapshot): boolean {
  return a.status === 'CONFIRMED' && a.checkedInAt === null && Number.isFinite(Date.parse(a.startAt)) && Number.isFinite(Date.parse(a.endAt)) && Date.parse(a.startAt) < Date.parse(a.endAt);
}
export function canMarkAppointmentNoShow(a: Snapshot, now = Date.now()): boolean {
  const eligible = Date.parse(a.noShowEligibleAt ?? '');
  return canModifyAppointment(a) && Number.isFinite(now) && Number.isFinite(eligible) && now >= eligible;
}
export function appointmentActionBlocker(a: Snapshot, action: AppointmentLifecycleAction, now = Date.now()): string | null {
  if (!canModifyAppointment(a)) return 'Chỉ xử lý lịch đã xác nhận, chưa check-in và còn hợp lệ. Lịch này không còn đủ điều kiện.';
  if (action !== 'no-show') return null;
  const eligible = Date.parse(a.noShowEligibleAt ?? '');
  if (!Number.isFinite(eligible)) return 'Chưa nhận được thời điểm cho phép ghi nhận không đến từ S2. Hãy tải lại dữ liệu.';
  if (now < eligible) return `Chỉ ghi nhận không đến từ ${new Date(eligible).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})} nếu bệnh nhân chưa check-in.`;
  return null;
}
