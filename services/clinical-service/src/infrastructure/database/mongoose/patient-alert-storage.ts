import type { Connection } from 'mongoose';
import { PatientAlertModel } from './models/patient-alert.model.js';
const names = [
  'patient_alerts',
  'patient_alert_sets',
  'patient_alert_revisions',
  'patient_alert_requests',
] as const;
const unique = [
  ['patient_alert_sets', { facilityId: 1, patientId: 1 }],
  ['patient_alert_revisions', { facilityId: 1, alertId: 1, version: 1 }],
  ['patient_alert_requests', { facilityId: 1, actorAccountId: 1, idempotencyKey: 1 }],
] as const;
function dbOf(c: Connection) {
  if (!c.db || c.db.databaseName !== 'shms_clinical') throw new Error('Cần DB shms_clinical');
  return c.db;
}
export async function initializePatientAlerts(c: Connection) {
  const db = dbOf(c);
  for (const name of names)
    if (!(await db.listCollections({ name }).toArray()).length) {
      try {
        await db.createCollection(name);
      } catch (e) {
        if (!(e && typeof e === 'object' && 'code' in e && e.code === 48)) throw e;
      }
    }
  await PatientAlertModel.createIndexes();
  for (const [name, key] of unique) await db.collection(name).createIndex(key, { unique: true });
  await db
    .collection('patient_alert_revisions')
    .createIndex({ facilityId: 1, patientId: 1, alertId: 1, version: -1 });
  await db
    .collection('patient_alert_requests')
    .createIndex({ facilityId: 1, 'summary.visitId': 1, createdAt: -1 });
}
export async function assertPatientAlerts(c: Connection) {
  const db = dbOf(c);
  for (const name of names)
    if (!(await db.listCollections({ name }).toArray()).length)
      throw new Error('Chạy db:indexes S3.6');
  for (const [name, key] of unique) {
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
      throw new Error(`Thiếu unique index S3.6: ${name}`);
  }
}
