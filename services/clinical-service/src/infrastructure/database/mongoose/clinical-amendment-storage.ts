import type { Connection } from 'mongoose';
const name = 'clinical_amendment_requests';
const keys = [
  { facilityId: 1, actorAccountId: 1, idempotencyKey: 1 },
  { facilityId: 1, recordId: 1, versionNumber: 1 },
] as const;
function database(c: Connection) {
  const db = c.db;
  if (!db || db.databaseName !== 'shms_clinical') throw Error('Thiếu database S3');
  return db;
}
export async function initializeClinicalAmendments(c: Connection) {
  const db = database(c);
  if (!(await db.listCollections({ name }).toArray()).length) {
    try {
      await db.createCollection(name);
    } catch (e: unknown) {
      if (!(e && typeof e === 'object' && 'code' in e && e.code === 48)) throw e;
    }
  }
  for (const key of keys) await db.collection(name).createIndex(key, { unique: true });
  await assertClinicalAmendments(c);
}
export async function assertClinicalAmendments(c: Connection) {
  const db = database(c);
  if (!(await db.listCollections({ name }).toArray()).length)
    throw Error('Chạy db:indexes S3.9: thiếu clinical_amendment_requests');
  const indexes = await db.collection(name).indexes();
  for (const key of keys)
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
      throw Error('Chạy db:indexes S3.9: thiếu unique index đính chính');
}
