import type { Connection } from 'mongoose';
const requestKey = { facilityId: 1, actorAccountId: 1, idempotencyKey: 1 } as const;
export async function initializeAppointmentRescheduleStorage(connection: Connection) {
  const db = connection.db;
  if (!db || db.databaseName !== 'shms_access') throw new Error('Chỉ dùng shms_access');
  if (!(await db.listCollections({ name: 'appointment_reschedule_requests' }).toArray()).length) {
    try { await db.createCollection('appointment_reschedule_requests'); }
    catch (e) { if (!(e && typeof e === 'object' && 'code' in e && e.code === 48)) throw e; }
  }
  await db.collection('appointment_reschedule_requests').createIndex(requestKey, { unique: true });
  await db.collection('appointment_reschedule_requests').createIndex({ facilityId: 1, originalAppointmentId: 1 });
  await db.collection('appointment_reschedule_requests').createIndex({ facilityId: 1, newAppointmentId: 1 });
}
export async function assertAppointmentRescheduleStorage(connection: Connection) {
  const db = connection.db;
  if (!db || db.databaseName !== 'shms_access') throw new Error('Thiếu database S2');
  if (!(await db.listCollections({ name: 'appointment_reschedule_requests' }).toArray()).length) throw new Error('Chạy db:indexes S2.8');
  const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const requests = await db.collection('appointment_reschedule_requests').indexes();
  if (!requests.some(i => i.unique === true && !i.sparse && !i.partialFilterExpression && equal(i.key, requestKey))) throw new Error('Thiếu unique reschedule idempotency index');
  const appointments = await db.collection('appointments').indexes();
  if (!appointments.some(i => i.unique === true && !i.sparse && equal(i.key, { facilityId: 1, rescheduledFromId: 1 }) &&
    equal(i.partialFilterExpression, { rescheduledFromId: { $type: 'objectId' } }))) throw new Error('Thiếu unique reschedule predecessor index');
}
