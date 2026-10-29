export const APPOINTMENT_STATUSES = ['REQUESTED', 'CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED', 'NO_SHOW', 'RESCHEDULED'] as const;
export type AppointmentStatus = typeof APPOINTMENT_STATUSES[number];
// Một cuộc hẹn đã được xác nhận tiêu thụ một chỗ. Hủy/đổi lịch giải phóng chỗ.
// S2.7 chỉ tạo CONFIRMED và chuyển CONFIRMED -> CANCELLED.
export const CAPACITY_STATUSES = ['CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW'] as const;
export function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart < bEnd && bStart < aEnd; // Các khoảng [start, end); hai lịch sát nhau được phép.
}
export function serviceFitsSlot(
  service: { serviceType: string; durationMinutes: number; requiresRoom: boolean },
  slot: { mode: string; startAt: Date; endAt: Date; roomId: unknown },
): boolean {
  return Number.isInteger(service.durationMinutes) && service.durationMinutes >= 1 &&
    service.durationMinutes * 60000 <= slot.endAt.getTime() - slot.startAt.getTime() &&
    ((slot.mode === 'IN_PERSON' && service.serviceType === 'EXAM' && !!slot.roomId) ||
     (slot.mode === 'ONLINE' && service.serviceType === 'TELECONSULT' && !service.requiresRoom && slot.roomId === null));
}


export function canRescheduleAppointment(
  appointment: { status: string; startAt: Date; checkedInAt: Date | null }, now: Date,
): boolean {
  return appointment.status === 'CONFIRMED' && appointment.checkedInAt === null &&
    appointment.startAt instanceof Date && Number.isFinite(appointment.startAt.getTime()) && appointment.startAt > now;
}
