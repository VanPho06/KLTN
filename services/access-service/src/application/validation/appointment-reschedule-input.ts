import { CatalogError } from '../errors/catalog.error.js';
import { mutationId } from './catalog-mutation.js';
import { expectedVersion, strictObject } from './doctor-schedule-input.js';
import type { RescheduleAppointmentCommand } from '../ports/appointment-reschedule.repository.js';
export function parseRescheduleAppointment(id: unknown, body: unknown, key: unknown): RescheduleAppointmentCommand {
  const b = strictObject(body, ['expectedVersion', 'newSlotId', 'reason']);
  if (typeof key !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key)) {
    throw new CatalogError('INVALID_INPUT', 'Cần Idempotency-Key UUID v4; giữ nguyên khi gửi lại cùng yêu cầu');
  }
  if (typeof b.reason !== 'string' || !b.reason.trim() || b.reason.length > 1000 || /[\u0000-\u001f]/.test(b.reason)) {
    throw new CatalogError('INVALID_INPUT', 'Lý do đổi lịch phải có 1–1000 ký tự, không có ký tự điều khiển');
  }
  return { appointmentId: mutationId(id), expectedVersion: expectedVersion(b.expectedVersion), newSlotId: mutationId(b.newSlotId), reason: b.reason.trim(), idempotencyKey: key.toLowerCase() };
}
