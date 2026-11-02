import type { Connection } from 'mongoose';
import { DiagnosticOrderModel } from './models/diagnostic-order.model.js';
const required = [
  ['diagnostic_orders', { sourceDraftId: 1, sourceDraftVersion: 1 }],
  ['diagnostic_orders', { eventId: 1 }],
  ['diagnostic_order_issue_requests', { facilityId: 1, actorAccountId: 1, idempotencyKey: 1 }],
  ['diagnostic_order_issue_requests', { orderId: 1 }],
] as const;
function db(c: Connection) {
  if (!c.db || c.db.databaseName !== 'shms_clinical') throw Error('Thiếu database S3');
  return c.db;
}
export async function initializeDiagnosticIssues(c: Connection) {
  const d = db(c);
  for (const name of ['diagnostic_orders', 'diagnostic_order_issue_requests'])
    if (!(await d.listCollections({ name }).toArray()).length) {
      try {
        await d.createCollection(name);
      } catch (e: unknown) {
        if (!(e && typeof e === 'object' && 'code' in e && e.code === 48)) throw e;
      }
    }
  await DiagnosticOrderModel.createIndexes();
  for (const [name, key] of required)
    if (name === 'diagnostic_order_issue_requests')
      await d.collection(name).createIndex(key, { unique: true });
  await d
    .collection('outbox_events')
    .createIndex({ eventType: 1, status: 1, nextAttemptAt: 1, createdAt: 1 });
  await d
    .collection('outbox_events')
    .createIndex({ eventType: 1, status: 1, leaseUntil: 1, createdAt: 1 });
  await assertDiagnosticIssues(c);
}
export async function assertDiagnosticIssues(c: Connection) {
  const d = db(c);
  for (const [name, key] of required) {
    if (!(await d.listCollections({ name }).toArray()).length)
      throw Error('Chạy db:indexes S3.16: thiếu collection chỉ định');
    const indexes = await d.collection(name).indexes();
    if (
      !indexes.some(
        (i) =>
          i.unique === true &&
          !i.sparse &&
          !i.partialFilterExpression &&
          (!i.collation || i.collation.locale === 'simple') &&
          JSON.stringify(i.key) === JSON.stringify(key),
      ) ||
      indexes.some((i) => i.expireAfterSeconds !== undefined)
    )
      throw Error('Chạy db:indexes S3.16: thiếu index hoặc có TTL không phù hợp');
  }
}
