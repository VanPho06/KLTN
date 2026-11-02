import {
  initializeDiagnosticIssues,
  assertDiagnosticIssues,
} from './diagnostic-issue-storage.js';
import {
  initializeDiagnosticDrafts,
  assertDiagnosticDrafts,
} from './diagnostic-draft-storage.js';
import { initializePrescriptions, assertPrescriptions } from './prescription-storage.js';
import {
  initializeClinicalAmendments,
  assertClinicalAmendments,
} from './clinical-amendment-storage.js';
import {
  initializeClinicalDiagnoses,
  assertClinicalDiagnoses,
} from './clinical-diagnosis-storage.js';
import { initializePatientAlerts, assertPatientAlerts } from './patient-alert-storage.js';
import type { Connection } from 'mongoose';
import {
  initializeClinicalObservations,
  assertClinicalObservations,
} from './clinical-observation-storage.js';
import { ClinicalRecordModel } from './models/clinical-record.model.js';
import { ClinicalRecordVersionModel } from './models/clinical-record-version.model.js';
function database(connection: Connection) {
  const db = connection.db;
  if (!db || db.databaseName !== 'shms_clinical') throw new Error('Thiếu database S3');
  return db;
}
export async function initializeClinicalStorage(connection: Connection) {
  const db = database(connection);
  for (const name of [
    'clinical_records',
    'audit_events',
    'clinical_draft_save_requests',
    'clinical_record_versions',
    'clinical_sign_requests',
    'outbox_events',
    'nursing_intakes',
    'nursing_intake_requests',
  ]) {
    if (!(await db.listCollections({ name }).toArray()).length) {
      try {
        await db.createCollection(name);
      } catch (e: unknown) {
        if (!(e && typeof e === 'object' && 'code' in e && e.code === 48)) throw e;
      }
    }
  }
  // createIndexes keeps existing unrelated indexes. No drop/syncIndexes.
  await ClinicalRecordModel.createIndexes();
  await ClinicalRecordVersionModel.createIndexes();
  await db
    .collection('audit_events')
    .createIndex({ facilityId: 1, targetType: 1, targetId: 1, occurredAt: -1 });
  await db
    .collection('clinical_draft_save_requests')
    .createIndex({ facilityId: 1, actorAccountId: 1, idempotencyKey: 1 }, { unique: true });
  await db
    .collection('clinical_draft_save_requests')
    .createIndex({ facilityId: 1, recordId: 1, createdAt: -1 });
  await db
    .collection('clinical_sign_requests')
    .createIndex({ facilityId: 1, actorAccountId: 1, idempotencyKey: 1 }, { unique: true });
  await db
    .collection('clinical_sign_requests')
    .createIndex({ facilityId: 1, recordId: 1, createdAt: -1 });
  await db.collection('outbox_events').createIndex({ eventId: 1 }, { unique: true });
  await db
    .collection('outbox_events')
    .createIndex({ status: 1, nextAttemptAt: 1, createdAt: 1 });
  await db
    .collection('outbox_events')
    .createIndex({ aggregateType: 1, aggregateId: 1, createdAt: 1 });
  await db.collection('outbox_events').createIndex({ correlationId: 1 });
  await db.collection('nursing_intakes').createIndex({facilityId:1,visitId:1},{unique:true});
  await db.collection('nursing_intake_requests').createIndex({facilityId:1,actorAccountId:1,idempotencyKey:1},{unique:true});
  await initializePrescriptions(connection);
  await initializeClinicalAmendments(connection);
  await initializeClinicalDiagnoses(connection);
  await initializeClinicalObservations(connection);
  await initializePatientAlerts(connection);
  await initializeDiagnosticDrafts(connection);
  await initializeDiagnosticIssues(connection);
  await assertClinicalStorage(connection);
}
export async function assertClinicalStorage(connection: Connection) {
  await assertDiagnosticIssues(connection);
  await assertDiagnosticDrafts(connection);
  await assertPrescriptions(connection);
  await assertClinicalAmendments(connection);
  await assertClinicalDiagnoses(connection);
  await assertClinicalObservations(connection);
  await assertPatientAlerts(connection);
  const db = database(connection);
  for (const name of [
    'clinical_records',
    'audit_events',
    'clinical_draft_save_requests',
    'clinical_record_versions',
    'clinical_sign_requests',
    'outbox_events',
    'nursing_intakes',
    'nursing_intake_requests',
  ])
    if (!(await db.listCollections({ name }).toArray()).length)
      throw new Error('Chạy db:indexes S3.3 của clinical-service');
  for (const [name, key] of [
    ['clinical_record_versions', { clinicalRecordId: 1, versionNumber: 1 }],
    ['clinical_sign_requests', { facilityId: 1, actorAccountId: 1, idempotencyKey: 1 }],
    ['outbox_events', { eventId: 1 }],
    ['nursing_intakes', {facilityId:1,visitId:1}],
    ['nursing_intake_requests', {facilityId:1,actorAccountId:1,idempotencyKey:1}],
  ] as const) {
    const indexes = await db.collection(name).indexes();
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
      throw new Error(`Chạy db:indexes S3.3: thiếu unique index của ${name}`);
  }
  const receipts = await db.collection('clinical_draft_save_requests').indexes();
  if (
    !receipts.some(
      (i) =>
        i.unique === true &&
        !i.sparse &&
        !i.partialFilterExpression &&
        (!i.collation || i.collation.locale === 'simple') &&
        JSON.stringify(i.key) ===
          JSON.stringify({ facilityId: 1, actorAccountId: 1, idempotencyKey: 1 }),
    )
  )
    throw new Error('Chạy db:indexes S3.2: thiếu unique receipt index');
  const indexes = await db.collection('clinical_records').indexes();
  if (
    !indexes.some(
      (i) =>
        i.unique === true &&
        !i.sparse &&
        !i.partialFilterExpression &&
        (!i.collation || i.collation.locale === 'simple') &&
        JSON.stringify(i.key) === JSON.stringify({ facilityId: 1, visitId: 1 }),
    )
  )
    throw new Error('Thiếu unique index facilityId/visitId');
}
