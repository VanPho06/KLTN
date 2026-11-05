
import type { Connection } from 'mongoose';

import {
  initializeClinicalInbox,
  assertClinicalInbox,
} from './clinical-inbox-storage.js';

function database(connection: Connection) {
  const db = connection.db;

  if (!db || db.databaseName !== 'shms_access') {
    throw new Error('JOURNEY_INBOX_DATABASE_UNAVAILABLE');
  }

  return db;
}

export async function initializeJourneyClinicalInbox(
  connection: Connection,
): Promise<void> {
  const db = database(connection);

  // Reuse the existing shared Inbox collection and indexes.
  await initializeClinicalInbox(connection);

  if (
    !(await db.listCollections({
      name: 'journey_clinical_evidence',
    }).toArray()).length
  ) {
    try {
      await db.createCollection('journey_clinical_evidence');
    } catch (error: unknown) {
      if (
        !(error &&
          typeof error === 'object' &&
          'code' in error &&
          error.code === 48)
      ) {
        throw error;
      }
    }
  }

  const evidence = db.collection('journey_clinical_evidence');

  await evidence.createIndex(
    { facilityId: 1, visitId: 1 },
    { unique: true },
  );

  await evidence.createIndex(
    { facilityId: 1, planId: 1 },
    { unique: true },
  );

  await evidence.createIndex({
    facilityId: 1,
    status: 1,
    receivedAt: -1,
  });

  await assertJourneyClinicalInbox(connection);
}

export async function assertJourneyClinicalInbox(
  connection: Connection,
): Promise<void> {
  await assertClinicalInbox(connection);

  const db = database(connection);
  const indexes = await db
    .collection('journey_clinical_evidence')
    .indexes();

  const matches = (expected: object) =>
    indexes.some(index =>
      index.unique === true &&
      !index.sparse &&
      !index.partialFilterExpression &&
      JSON.stringify(index.key) === JSON.stringify(expected),
    );

  if (
    !matches({ facilityId: 1, visitId: 1 }) ||
    !matches({ facilityId: 1, planId: 1 })
  ) {
    throw new Error(
      'Missing Journey Clinical evidence unique indexes',
    );
  }
}
