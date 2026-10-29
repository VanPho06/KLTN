import { localDate } from '../scheduling/doctor-schedule.js';
export const VISIT_STATUSES = ['CHECKED_IN','WAITING','IN_EXAMINATION','WAITING_RESULTS','CLINICALLY_COMPLETED','CLOSED','CANCELLED'] as const;
export type VisitStatus = typeof VISIT_STATUSES[number];
// Quy tắc S2.9: tiếp nhận trực tiếp trong cùng ngày địa phương của lịch hẹn.
// Không phải quy định chung của mọi bệnh viện; khoảng đến sớm/muộn chi tiết chưa áp dụng.
export function isAppointmentDay(startAt: Date, now: Date, timeZone: string): boolean {
  return Number.isFinite(startAt.getTime()) && Number.isFinite(now.getTime()) &&
    localDate(startAt,timeZone) === localDate(now,timeZone);
}
