import { dateNumber, expandSchedule, type ScheduleConfiguration, type ScheduleMode } from './doctor-schedule.js';
export const SLOT_STATUSES = ['OPEN','FULL','BLOCKED','CLOSED'] as const;
export type SlotStatus = typeof SLOT_STATUSES[number];
export interface SlotDateRange {fromDate: string; toDate: string;}
export interface PlannedSlot {
  date: string; startAt: Date; endAt: Date; mode: ScheduleMode; roomId: string|null; capacity: number;
}
export class SlotRuleError extends Error {
  constructor(message: string) {super(message);this.name='SlotRuleError';}
}
export function slotRule(condition: unknown, message: string): asserts condition {
  if (!condition) throw new SlotRuleError(message);
}
export function validateSlotRange(range: SlotDateRange): void {
  const days = (dateNumber(range.toDate)-dateNumber(range.fromDate))/86400000+1;
  slotRule(days>=1 && days<=31,'Khoảng sinh/xem slot phải từ 1 đến 31 ngày, tính cả ngày cuối');
}
// Pure function: cùng lịch, range và cutoff thì ra cùng phương án. Chưa ghi DB/giữ chỗ.
export function planAppointmentSlots(schedule: ScheduleConfiguration, timeZone: string, range: SlotDateRange, cutoff: Date) {
  validateSlotRange(range);
  slotRule(dateNumber(range.fromDate)>=dateNumber(schedule.validFromDate) && dateNumber(range.toDate)<=dateNumber(schedule.validToDate),
    'Khoảng yêu cầu phải nằm trọn trong thời gian hiệu lực của lịch');
  const slots: PlannedSlot[] = []; let skippedPastCount=0,totalCandidateCount=0;
  for (const window of expandSchedule(schedule,timeZone,range)) {
    for (let start=window.startAt.getTime();start<window.endAt.getTime();start+=schedule.slotDurationMinutes*60000) {
      totalCandidateCount++;
      slotRule(totalCandidateCount<=500,'Tối đa 500 slot trong một yêu cầu; hãy chia nhỏ khoảng ngày');
      const end=start+schedule.slotDurationMinutes*60000;
      slotRule(end<=window.endAt.getTime(),'Khoảng làm việc không chia hết cho thời lượng slot');
      if (start<=cutoff.getTime()) {skippedPastCount++;continue;}
      slots.push({date:window.date,startAt:new Date(start),endAt:new Date(end),mode:window.mode,roomId:window.roomId,capacity:schedule.capacityPerSlot});
    }
  }
  return {slots,skippedPastCount,totalCandidateCount};
}
export function validateSlotCounters(capacity: number, reservedCount: number, status: SlotStatus): void {
  slotRule(Number.isInteger(capacity) && capacity>=1 && capacity<=20,'capacity phải là số nguyên 1–20');
  slotRule(Number.isInteger(reservedCount) && reservedCount>=0 && reservedCount<=capacity,'reservedCount phải trong 0..capacity');
  slotRule((SLOT_STATUSES as readonly string[]).includes(status),'status slot không hợp lệ');
  slotRule(status!=='OPEN' || reservedCount<capacity,'Slot OPEN phải còn chỗ');
  slotRule(status!=='FULL' || reservedCount===capacity,'Slot FULL phải đủ số chỗ đã giữ');
}
