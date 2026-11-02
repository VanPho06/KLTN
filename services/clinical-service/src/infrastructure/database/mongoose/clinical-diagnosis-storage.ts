import type { Connection } from 'mongoose';
const collectionName = 'clinical_diagnosis_requests';
const receiptKey = { facilityId: 1, actorAccountId: 1, idempotencyKey: 1 } as const;
const revisionKey = { facilityId: 1, recordId: 1, afterVersion: -1 } as const;
function database(connection: Connection) {
  const db = connection.db;
  if (!db || db.databaseName !== 'shms_clinical') throw Error('Thiếu database S3');
  return db;
}
export async function initializeClinicalDiagnoses(connection: Connection) {
  const db = database(connection);
  if (!(await db.listCollections({ name: collectionName }).toArray()).length) {
    try {
      await db.createCollection(collectionName);
    } catch (e: unknown) {
      if (!(e && typeof e === 'object' && 'code' in e && e.code === 48)) throw e;
    }
  }
  await db.collection(collectionName).createIndex(receiptKey, { unique: true });
  await db.collection(collectionName).createIndex(revisionKey, { unique: true });
  await assertClinicalDiagnoses(connection);
}
export async function assertClinicalDiagnoses(connection: Connection) {
  const db = database(connection);
  if (!(await db.listCollections({ name: collectionName }).toArray()).length)
    throw Error('Chạy db:indexes S3.8: thiếu clinical_diagnosis_requests');
  const indexes = await db.collection(collectionName).indexes();
  for (const key of [receiptKey, revisionKey]) {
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
      throw Error('Chạy db:indexes S3.8: thiếu unique index chẩn đoán');
  }
}
