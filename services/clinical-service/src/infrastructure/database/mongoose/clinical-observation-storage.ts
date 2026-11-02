import type { Connection } from 'mongoose';
import { ClinicalObservationModel } from './models/clinical-observation.model.js';
export async function initializeClinicalObservations(connection: Connection) {
  const db = connection.db;
  if (!db || db.databaseName !== 'shms_clinical') throw new Error('Thiếu database S3');
  for (const name of ['clinical_observations', 'clinical_observation_requests']) {
    if (!(await db.listCollections({ name }).toArray()).length) {
      try {
        await db.createCollection(name);
      } catch (e) {
        if (!(e && typeof e === 'object' && 'code' in e && e.code === 48)) throw e;
      }
    }
  }
  await ClinicalObservationModel.createIndexes();
  await db
    .collection('clinical_observation_requests')
    .createIndex({ facilityId: 1, actorAccountId: 1, idempotencyKey: 1 }, { unique: true });
  await db
    .collection('clinical_observation_requests')
    .createIndex({ facilityId: 1, 'summary.observation.visitId': 1, createdAt: -1 });
}
export async function assertClinicalObservations(connection: Connection) {
  const db = connection.db;
  if (!db || db.databaseName !== 'shms_clinical') throw new Error('Thiếu database S3');
  for (const [name, key, partial] of [
    [
      'clinical_observations',
      { facilityId: 1, correctionOfId: 1 },
      { correctionOfId: { $type: 'objectId' } },
    ],
    [
      'clinical_observation_requests',
      { facilityId: 1, actorAccountId: 1, idempotencyKey: 1 },
      undefined,
    ],
  ] as const) {
    if (!(await db.listCollections({ name }).toArray()).length)
      throw new Error('Chạy db:indexes S3.5');
    const indexes = await db.collection(name).indexes();
    if (
      !indexes.some(
        (i) =>
          i.unique === true &&
          !i.sparse &&
          (!i.collation || i.collation.locale === 'simple') &&
          JSON.stringify(i.key) === JSON.stringify(key) &&
          JSON.stringify(i.partialFilterExpression) === JSON.stringify(partial),
      )
    )
      throw new Error(`Thiếu index S3.5: ${name}`);
  }
}
