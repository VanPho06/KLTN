import { CatalogError } from '../errors/catalog.error.js';
import { mutationId } from './catalog-mutation.js';
import { expectedVersion, strictObject, parsePreview } from './doctor-schedule-input.js';
import { localClock, nextDate } from '../../domain/scheduling/doctor-schedule.js';
import { VISIT_STATUSES, type VisitStatus } from '../../domain/reception/visit.js';
import type { CheckInCommand, VisitQuery } from '../ports/reception.repository.js';
export function parseCheckIn(id: unknown, input: unknown, key: unknown): CheckInCommand {
  const b = strictObject(input,['expectedVersion']);
  if (typeof key !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key)) {
    throw new CatalogError('INVALID_INPUT','Cần Idempotency-Key UUID v4; giữ nguyên key và body khi gửi lại');
  }
  return { appointmentId:mutationId(id),expectedVersion:expectedVersion(b.expectedVersion),idempotencyKey:key.toLowerCase() };
}
export function parseVisitQuery(input: unknown, timeZone: string): VisitQuery {
  const b = strictObject(input,['fromDate','toDate','page','limit','patientId','doctorId','roomId','status']);
  const range = parsePreview({fromDate:b.fromDate,toDate:b.toDate}), utc=localClock(timeZone);
  function number(v: unknown, fallback: number, max: number) {
    if (v === undefined) return fallback;
    if (typeof v !== 'string' || !/^[1-9]\d*$/.test(v) || Number(v)>max) throw new CatalogError('INVALID_INPUT','page/limit không hợp lệ');
    return Number(v);
  }
  const q:VisitQuery={fromAt:utc(range.fromDate,0),toAt:utc(nextDate(range.toDate),0),page:number(b.page,1,1000),limit:number(b.limit,20,50)};
  for (const k of ['patientId','doctorId','roomId'] as const) if(b[k]!==undefined) q[k]=mutationId(b[k]);
  if(b.status!==undefined){
    if(!(VISIT_STATUSES as readonly unknown[]).includes(b.status)) throw new CatalogError('INVALID_INPUT','Trạng thái lượt khám không hợp lệ');
    q.status=b.status as VisitStatus;
  }
  return q;
}
