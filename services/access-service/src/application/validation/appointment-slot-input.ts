import { CatalogError } from '../errors/catalog.error.js';
import { mutationId } from './catalog-mutation.js';
import { strictObject, expectedVersion } from './doctor-schedule-input.js';
import { SLOT_STATUSES, validateSlotRange, type SlotDateRange, type SlotStatus } from '../../domain/scheduling/appointment-slot.js';
import { localClock, nextDate } from '../../domain/scheduling/doctor-schedule.js';
import type { AppointmentSlotQuery } from '../ports/appointment-slot.repository.js';
function bad(message: string): never {throw new CatalogError('INVALID_INPUT',message);}
function text(value: unknown, label: string, max: number): string {
  if (typeof value!=='string' || !value.trim() || value.length>max || /[\u0000-\u001f]/.test(value)) bad(`${label} phải là chuỗi 1–${max} ký tự`);
  return value.trim();
}
function range(b: Record<string,unknown>): SlotDateRange {
  const r={fromDate:text(b.fromDate,'fromDate',10),toDate:text(b.toDate,'toDate',10)};
  validateSlotRange(r);return r;
}
export function parseSlotPreview(query: unknown): SlotDateRange {return range(strictObject(query,['fromDate','toDate']));}
export function parseSlotGeneration(body: unknown, header: unknown) {
  const b=strictObject(body,['expectedScheduleVersion','fromDate','toDate']);
  if (typeof header!=='string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(header)) bad('Cần header Idempotency-Key là UUID v4; giữ nguyên key khi gửi lại cùng yêu cầu');
  if(typeof b.expectedScheduleVersion!=='number'||!Number.isInteger(b.expectedScheduleVersion)||b.expectedScheduleVersion<0||b.expectedScheduleVersion>2147483647)bad('expectedScheduleVersion phải là Int32 không âm');
  return {...range(b),expectedScheduleVersion:b.expectedScheduleVersion,idempotencyKey:header.toLowerCase()};
}
export function parseSlotStatus(body: unknown) {
  const b=strictObject(body,['expectedVersion','reason']);
  return {expectedVersion:expectedVersion(b.expectedVersion),reason:text(b.reason,'reason',500)};
}
function pageNumber(v: unknown, fallback: number, max: number): number {
  if (v===undefined) return fallback;
  if (typeof v!=='string' || !/^[1-9]\d*$/.test(v) || Number(v)>max) bad(`page/limit phải là số nguyên 1–${max}`);
  return Number(v);
}
export function parseSlotQuery(query: unknown, timeZone: string): AppointmentSlotQuery {
  const b=strictObject(query,['fromDate','toDate','page','limit','futureOnly','scheduleId','practitionerId','specialtyId','status','mode','departmentId']);
  const r=range(b),utc=localClock(timeZone);
  const result: AppointmentSlotQuery={fromAt:utc(r.fromDate,0),toAt:utc(nextDate(r.toDate),0),page:pageNumber(b.page,1,1000),limit:pageNumber(b.limit,20,50),futureOnly:true};
  if (b.futureOnly!==undefined) {if(b.futureOnly!=='true'&&b.futureOnly!=='false')bad('futureOnly phải là true hoặc false');result.futureOnly=b.futureOnly==='true';}
  for (const key of ['scheduleId','practitionerId','specialtyId','departmentId'] as const) if (b[key]!==undefined) result[key]=mutationId(b[key]);
  if (b.status!==undefined) {if(!(SLOT_STATUSES as readonly unknown[]).includes(b.status))bad('status không hợp lệ');result.status=b.status as SlotStatus;}
  if (b.mode!==undefined) {if(b.mode!=='IN_PERSON'&&b.mode!=='ONLINE')bad('mode không hợp lệ');result.mode=b.mode;}
  return result;
}
