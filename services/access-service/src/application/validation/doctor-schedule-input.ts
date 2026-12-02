import { CatalogError } from '../errors/catalog.error.js';
import { mutationId } from './catalog-mutation.js';
import { SCHEDULE_STATUSES, validateConfiguration, dateNumber, type ScheduleConfiguration, type ScheduleMode, type ScheduleStatus } from '../../domain/scheduling/doctor-schedule.js';
import type { DoctorScheduleQuery, PractitionerQuery } from '../ports/doctor-schedule.repository.js';
function bad(message: string): never {throw new CatalogError('INVALID_INPUT',message);}
export function strictObject(value: unknown, keys: readonly string[]): Record<string,unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad('Cần JSON object');
  for (const k of Object.keys(value)) if (!keys.includes(k)) bad(`Trường không được phép: ${k.slice(0,50)}`);
  return value as Record<string,unknown>;
}
function str(value: unknown, field: string, max=500): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f]/.test(value)) bad(`${field} phải là chuỗi 1–${max} ký tự`);
  return value.trim();
}
function integer(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) bad(`${field} phải là số nguyên ${min}–${max}`);
  return value;
}
export function expectedVersion(value: unknown) {return integer(value,'expectedVersion',0,2147483646);}
const configKeys = ['roomId','validFromDate','validToDate','weeklyWindows','exceptions','slotDurationMinutes','capacityPerSlot'];
export function configuration(b: Record<string,unknown>): ScheduleConfiguration {
  if (!Array.isArray(b.weeklyWindows) || !Array.isArray(b.exceptions)) bad('weeklyWindows và exceptions phải là mảng');
  if (b.weeklyWindows.length > 50 || b.exceptions.length > 200) bad('Vượt giới hạn số khoảng làm việc/ngoại lệ');
  const config: ScheduleConfiguration = {
    roomId: b.roomId === null ? null : mutationId(b.roomId),
    validFromDate:str(b.validFromDate,'validFromDate',10), validToDate:str(b.validToDate,'validToDate',10),
    slotDurationMinutes:integer(b.slotDurationMinutes ?? 30,'slotDurationMinutes',1,1440),
    capacityPerSlot:integer(b.capacityPerSlot ?? 1,'capacityPerSlot',1,20),
    weeklyWindows:b.weeklyWindows.map(v=>{
      const w = strictObject(v,['dayOfWeek','startMinute','endMinute','mode']);
      if (w.mode !== 'IN_PERSON' && w.mode !== 'ONLINE') bad('mode phải là IN_PERSON hoặc ONLINE');
      return {dayOfWeek:integer(w.dayOfWeek,'dayOfWeek',1,7),startMinute:integer(w.startMinute,'startMinute',0,1439),
        endMinute:integer(w.endMinute,'endMinute',1,1440),mode:w.mode as ScheduleMode};
    }),
    exceptions:b.exceptions.map(v=>{
      const e = strictObject(v,['date','startMinute','endMinute','type','reason']);
      if (e.type !== 'BLOCK') bad('Bước này chỉ hỗ trợ ngoại lệ BLOCK');
      return {date:str(e.date,'date',10),startMinute:integer(e.startMinute,'startMinute',0,1439),endMinute:integer(e.endMinute,'endMinute',1,1440),type:'BLOCK',reason:str(e.reason,'reason')};
    }),
  };
  validateConfiguration(config); return config;
}
export function parseScheduleCreate(value: unknown) {
  const b = strictObject(value,[...configKeys,'practitionerId','specialtyId']);
  return {operation:'CREATE' as const,practitionerId:mutationId(b.practitionerId),specialtyId:mutationId(b.specialtyId),fields:configuration(b)};
}
export function parseScheduleUpdate(value: unknown) {
  const b = strictObject(value,[...configKeys,'expectedVersion']);
  return {expectedVersion:expectedVersion(b.expectedVersion),fields:configuration(b)};
}
export function parseScheduleAction(value: unknown) {
  const b = strictObject(value,['expectedVersion','reason']);
  return {expectedVersion:expectedVersion(b.expectedVersion),reason:str(b.reason,'reason')};
}
function queryPage(v: unknown, field: string, fallback: number, max: number) {
  if (v === undefined) return fallback;
  if (typeof v !== 'string' || !/^[1-9]\d*$/.test(v)) bad(`${field} query không hợp lệ`);
  return integer(Number(v),field,1,max);
}
export function parseScheduleQuery(v: unknown): DoctorScheduleQuery {
  const b = strictObject(v,['page','limit','practitionerId','specialtyId','status','departmentId']);
  const q:DoctorScheduleQuery = {page:queryPage(b.page,'page',1,1000),limit:queryPage(b.limit,'limit',10,20)};
  if (b.departmentId !== undefined) q.departmentId = mutationId(b.departmentId);
  if (b.practitionerId !== undefined) q.practitionerId = mutationId(b.practitionerId);
  if (b.specialtyId !== undefined) q.specialtyId = mutationId(b.specialtyId);
  if (b.status !== undefined) {
    if (!(SCHEDULE_STATUSES as readonly unknown[]).includes(b.status)) bad('status không hợp lệ');
    q.status = b.status as ScheduleStatus;
  }
  return q;
}
export function parsePractitionerQuery(v: unknown): PractitionerQuery {
  const b = strictObject(v,['page','limit','q','specialtyId']);
  const q:PractitionerQuery = {page:queryPage(b.page,'page',1,1000),limit:queryPage(b.limit,'limit',10,20)};
  if (b.q !== undefined) q.q = str(b.q,'q',100);
  if (b.specialtyId !== undefined) q.specialtyId = mutationId(b.specialtyId);
  return q;
}
export function parsePreview(v: unknown) {
  const b = strictObject(v,['fromDate','toDate']);
  const fromDate = str(b.fromDate,'fromDate',10), toDate = str(b.toDate,'toDate',10);
  const days = (dateNumber(toDate)-dateNumber(fromDate))/86400000+1;
  if (days < 1 || days > 31) bad('Mỗi lần xem trước tối đa 31 ngày');
  return {fromDate,toDate};
}
