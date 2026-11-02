import type { Connection } from 'mongoose';
import { PrescriptionModel } from './models/prescription.model.js';
const required = [
  ['prescriptions', { facilityId: 1, visitId: 1 }, { status: { $in: ['DRAFT', 'SIGNED'] } }],
  [
    'prescriptions',
    { 'replacement.sourcePrescriptionId': 1 },
    { 'replacement.sourcePrescriptionId': { $type: 'objectId' } },
  ],
  [
    'prescription_replacement_requests',
    { facilityId: 1, actorAccountId: 1, idempotencyKey: 1 },
    null,
  ],
  ['prescription_replacement_requests', { sourcePrescriptionId: 1 }, null],
  ['prescription_replacement_requests', { prescriptionId: 1 }, null],
  ['prescription_revoke_requests', { facilityId: 1, actorAccountId: 1, idempotencyKey: 1 }, null],
  ['prescription_revoke_requests', { prescriptionId: 1 }, null],
  ['prescriptions', { facilityId: 1, visitId: 1 }, { status: 'SIGNED' }],
  ['prescription_sign_requests', { facilityId: 1, actorAccountId: 1, idempotencyKey: 1 }, null],
  ['prescription_sign_requests', { prescriptionId: 1 }, null],
  ['prescriptions', { facilityId: 1, prescriptionNo: 1 }, null],
  ['prescriptions', { facilityId: 1, visitId: 1 }, { status: 'DRAFT' }],
  ['prescription_draft_requests', { facilityId: 1, actorAccountId: 1, idempotencyKey: 1 }, null],
  ['prescription_draft_requests', { facilityId: 1, visitId: 1, recordVersion: -1 }, null],
] as const;
function db(c: Connection) {
  if (!c.db || c.db.databaseName !== 'shms_clinical') throw Error('Thiếu database S3');
  return c.db;
}
export async function initializePrescriptions(c: Connection) {
  const d = db(c);
  for (const name of [
    'prescriptions',
    'prescription_draft_requests',
    'prescription_sign_requests',
    'prescription_revoke_requests',
    'prescription_replacement_requests',
  ])
    if (!(await d.listCollections({ name }).toArray()).length) {
      try {
        await d.createCollection(name);
      } catch (e: unknown) {
        if (!(e && typeof e === 'object' && 'code' in e && e.code === 48)) throw e;
      }
    }
  await PrescriptionModel.createIndexes();
  for (const [name, key] of required)
    if (
      name === 'prescription_draft_requests' ||
      name === 'prescription_sign_requests' ||
      name === 'prescription_revoke_requests' ||
      name === 'prescription_replacement_requests'
    )
      await d.collection(name).createIndex(key, { unique: true });
  await assertPrescriptions(c);
}
export async function assertPrescriptions(c: Connection) {
  const d = db(c);
  for (const [name, key, partial] of required) {
    if (!(await d.listCollections({ name }).toArray()).length)
      throw Error('Chạy db:indexes S3.13: thiếu collection toa');
    const indexes = await d.collection(name).indexes();
    if (
      !indexes.some(
        (i) =>
          i.unique === true &&
          !i.sparse &&
          (!i.collation || i.collation.locale === 'simple') &&
          JSON.stringify(i.key) === JSON.stringify(key) &&
          JSON.stringify(i.partialFilterExpression ?? null) === JSON.stringify(partial),
      )
    )
      throw Error('Chạy db:indexes S3.13: thiếu index toa');
  }
}
