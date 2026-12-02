import { CatalogError } from '../errors/catalog.error.js';
import { mutationId } from './catalog-mutation.js';
import { expectedVersion, strictObject, parsePreview } from './doctor-schedule-input.js';
import { localClock, nextDate } from '../../domain/scheduling/doctor-schedule.js';
import { APPOINTMENT_STATUSES, type AppointmentStatus } from '../../domain/scheduling/appointment.js';
import type { AppointmentQuery, CreateAppointmentCommand } from '../ports/appointment.repository.js';
function bad(message: string): never { throw new CatalogError('INVALID_INPUT', message); }
function text(v: unknown, max: number): string {
  if (typeof v !== 'string' || !v.trim() || v.length > max || /[\u0000-\u001f]/.test(v)) bad(`Cần chuỗi 1–${max} ký tự, không chứa ký tự điều khiển`);
  return v.trim();
}
export function parseAppointmentCreate(input: unknown, key: unknown): CreateAppointmentCommand {
  const b = strictObject(input, ['patientId', 'slotId', 'serviceId', 'reason']);
  if (typeof key !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key)) bad('Cần header Idempotency-Key là UUID v4');
  return { patientId: mutationId(b.patientId), slotId: mutationId(b.slotId), serviceId: mutationId(b.serviceId),
    reason: b.reason === undefined || b.reason === null ? null : text(b.reason, 2000), idempotencyKey: key.toLowerCase() };
}
export function parseAppointmentCancel(input: unknown) {
  const b = strictObject(input, ['expectedVersion', 'reason']);
  return { expectedVersion: expectedVersion(b.expectedVersion), reason: text(b.reason, 1000) };
}
export function parseAppointmentQuery(input: unknown, timeZone: string): AppointmentQuery {
  const b = strictObject(input, ['fromDate', 'toDate', 'page', 'limit', 'patientId', 'practitionerId', 'slotId', 'status', 'appointmentCode', 'appointmentCodeContains', 'search']);
  const range = parsePreview({ fromDate: b.fromDate, toDate: b.toDate }), utc = localClock(timeZone);
  function page(v: unknown, fallback: number, max: number): number {
    if (v === undefined) return fallback;
    if (typeof v !== 'string' || !/^[1-9]\d*$/.test(v) || Number(v) > max) bad('page/limit không hợp lệ');
    return Number(v);
  }
  const query: AppointmentQuery = { fromAt: utc(range.fromDate, 0), toAt: utc(nextDate(range.toDate), 0), page: page(b.page, 1, 1000), limit: page(b.limit, 20, 50) };
  for (const k of ['patientId', 'practitionerId', 'slotId'] as const) if (b[k] !== undefined) query[k] = mutationId(b[k]);
  if (b.status !== undefined) {
    if (!(APPOINTMENT_STATUSES as readonly unknown[]).includes(b.status)) bad('status không hợp lệ');
    query.status = b.status as AppointmentStatus;
  }
  if (b.appointmentCode !== undefined) query.appointmentCode = text(b.appointmentCode, 100).toUpperCase();
  if (b.appointmentCodeContains !== undefined) {
    if (b.appointmentCode !== undefined) bad('Chỉ dùng một bộ lọc mã lịch hẹn');
    const term = text(b.appointmentCodeContains, 100);
    if (term.length < 2) bad('Từ khóa mã lịch hẹn cần ít nhất 2 ký tự');
    query.appointmentCodeContains = term;
  }
  if (b.search !== undefined) {
    if (b.appointmentCode !== undefined || b.appointmentCodeContains !== undefined) bad('Không kết hợp tìm kiếm tổng hợp với bộ lọc mã chính xác/chuỗi con');
    const term = text(b.search, 100);
    if (term.length < 2) bad('Từ khóa cần ít nhất 2 ký tự');
    query.search = term;
  }
  return query;
}
