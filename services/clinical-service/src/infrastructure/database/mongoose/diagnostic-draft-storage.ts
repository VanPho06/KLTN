import type { Connection } from 'mongoose';
import { DiagnosticOrderDraftModel } from './models/diagnostic-order-draft.model.js';
const required = [
  ['diagnostic_order_drafts', { facilityId: 1, visitId: 1 }],
  ['diagnostic_order_draft_requests', { facilityId: 1, actorAccountId: 1, idempotencyKey: 1 }],
  ['diagnostic_order_draft_requests', { facilityId: 1, visitId: 1, recordVersion: -1 }],
] as const;
function db(c: Connection) {
  if (!c.db || c.db.databaseName !== 'shms_clinical') throw Error('Thiếu database S3');
  return c.db;
}
export async function initializeDiagnosticDrafts(c: Connection) {
  const d = db(c);
  for (const name of ['diagnostic_order_drafts', 'diagnostic_order_draft_requests'])
    if (!(await d.listCollections({ name }).toArray()).length) {
      try {
        await d.createCollection(name);
      } catch (e: unknown) {
        if (!(e && typeof e === 'object' && 'code' in e && e.code === 48)) throw e;
      }
    }
  await DiagnosticOrderDraftModel.createIndexes();
  for (const [name, key] of required)
    if (name === 'diagnostic_order_draft_requests')
      await d.collection(name).createIndex(key, { unique: true });
  await assertDiagnosticDrafts(c);
}
export async function assertDiagnosticDrafts(c: Connection) {
  const d = db(c);
  for (const [name, key] of required) {
    if (!(await d.listCollections({ name }).toArray()).length)
      throw Error('Chạy db:indexes S3.15: thiếu collection CLS');
    const indexes = await d.collection(name).indexes();
    if (
      !indexes.some(
        (i) =>
          i.unique === true &&
          !i.sparse &&
          !i.partialFilterExpression &&
          (!i.collation || i.collation.locale === 'simple') &&
          JSON.stringify(i.key) === JSON.stringify(key),
      )
    )
      throw Error('Chạy db:indexes S3.15: thiếu unique index CLS');
    if (indexes.some((i) => i.expireAfterSeconds !== undefined))
      throw Error('Collection bản nháp/lịch sử CLS không được đặt TTL');
  }
}
