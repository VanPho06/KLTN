import type { Connection } from 'mongoose';
import { CAPACITY_STATUSES } from '../../../../domain/scheduling/appointment.js';
const requestKey = { facilityId: 1, actorAccountId: 1, idempotencyKey: 1 } as const;
export async function initializeAppointmentStorage(connection: Connection) {
  const db = connection.db;
  if (!db || db.databaseName !== 'shms_access') throw new Error('Chỉ dùng shms_access');
  if (!(await db.listCollections({ name: 'appointment_booking_requests' }).toArray()).length) {
    try { await db.createCollection('appointment_booking_requests'); }
    catch (e) { if (!(e && typeof e === 'object' && 'code' in e && e.code === 48)) throw e; }
  }
  await db.collection('appointment_booking_requests').createIndex(requestKey, { unique: true });
  await db.collection('appointment_booking_requests').createIndex({ facilityId: 1, appointmentId: 1 });
}
export async function assertAppointmentStorage(connection: Connection) {
  const db = connection.db;
  if (!db || db.databaseName !== 'shms_access') throw new Error('Thiếu database S2');
  for (const name of ['appointments', 'appointment_booking_requests']) {
    if (!(await db.listCollections({ name }).toArray()).length) throw new Error('Chạy db:indexes S2.7');
  }
  const appointments = await db.collection('appointments').indexes();
  const keysEqual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  if (!appointments.some(i => i.unique === true && !i.sparse && !i.partialFilterExpression && keysEqual(i.key, { facilityId: 1, appointmentCode: 1 }))) throw new Error('Thiếu unique appointmentCode index');
  if (!appointments.some(i => i.unique === true && !i.sparse && keysEqual(i.key, { facilityId: 1, patientId: 1, slotId: 1 }) &&
    keysEqual(i.partialFilterExpression, { status: { $in: [...CAPACITY_STATUSES] } }))) throw new Error('Thiếu unique active patient/slot index');
  const receipts = await db.collection('appointment_booking_requests').indexes();
  if (!receipts.some(i => i.unique === true && !i.sparse && !i.partialFilterExpression && keysEqual(i.key, requestKey))) throw new Error('Thiếu booking idempotency index');
}
