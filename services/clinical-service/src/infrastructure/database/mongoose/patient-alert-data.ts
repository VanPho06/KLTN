import { Types, type mongo, type ClientSession } from 'mongoose';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import { MAX_ACTIVE_ALERTS, alertContent, isOpenAlert } from '../../../domain/patient-alert.js';
import type {
  PatientAlertView,
  AlertReview,
} from '../../../application/ports/patient-alert.repository.js';
import { PatientAlertModel, type PatientAlertDocument } from './models/patient-alert.model.js';
export interface AlertScope {
  facilityId: Types.ObjectId;
  patientId: Types.ObjectId;
}
export interface PatientAlertSet {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  patientId: Types.ObjectId;
  revision: number;
  lockVersion: number;
  createdAt: Date;
  updatedAt: Date;
}
export function alertView(a: PatientAlertDocument): PatientAlertView {
  return {
    id: a._id.toHexString(),
    facilityId: a.facilityId.toHexString(),
    patientId: a.patientId.toHexString(),
    ...alertContent(a),
    sourceVisitId: a.sourceVisitId?.toHexString() ?? null,
    recordedBy: a.recordedBy.toHexString(),
    verifiedBy: a.verifiedBy?.toHexString() ?? null,
    status: a.status,
    effectiveFrom: a.effectiveFrom.toISOString(),
    effectiveTo: a.effectiveTo?.toISOString() ?? null,
    version: a.version,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}
export async function validateAlert(a: PatientAlertDocument, scope: AlertScope) {
  try {
    for (const field of ['_id', 'facilityId', 'patientId', 'recordedBy'] as const)
      if (!(a[field] instanceof Types.ObjectId)) throw Error('id');
    if (!a.facilityId.equals(scope.facilityId) || !a.patientId.equals(scope.patientId))
      throw Error('scope');
    for (const field of ['sourceVisitId', 'verifiedBy'] as const)
      if (a[field] !== null && !(a[field] instanceof Types.ObjectId)) throw Error('optional id');
    for (const field of ['createdAt', 'updatedAt', 'effectiveFrom'] as const)
      if (!(a[field] instanceof Date) || !Number.isFinite(a[field].getTime())) throw Error('time');
    if (
      a.effectiveTo !== null &&
      (!(a.effectiveTo instanceof Date) || !Number.isFinite(a.effectiveTo.getTime()))
    )
      throw Error('end');
    if (
      !Number.isSafeInteger(a.version) ||
      a.version < 0 ||
      a.version > 2147483647 ||
      a.code === undefined ||
      a.severity === undefined
    )
      throw Error('raw fields');
    const c = alertContent(a);
    if (c.description !== a.description || c.code !== a.code || c.severity !== a.severity)
      throw Error('normalized content');
    await new PatientAlertModel(a).validate();
  } catch {
    throw new ClinicalError(
      'ALERT_DATA_INCONSISTENT',
      'Dữ liệu cảnh báo không hợp lệ; cần đối soát',
    );
  }
}
export function validateAlertSet(s: PatientAlertSet, scope: AlertScope) {
  if (
    !(s._id instanceof Types.ObjectId) ||
    !(s.facilityId instanceof Types.ObjectId) ||
    !(s.patientId instanceof Types.ObjectId) ||
    !s.facilityId.equals(scope.facilityId) ||
    !s.patientId.equals(scope.patientId) ||
    !Number.isSafeInteger(s.revision) ||
    s.revision < 0 ||
    s.revision > 2147483647 ||
    !Number.isSafeInteger(s.lockVersion) ||
    s.lockVersion < 1 ||
    !(s.createdAt instanceof Date) ||
    !(s.updatedAt instanceof Date) ||
    !Number.isFinite(+s.createdAt) ||
    !Number.isFinite(+s.updatedAt) ||
    s.updatedAt < s.createdAt
  )
    throw new ClinicalError('ALERT_DATA_INCONSISTENT', 'Phiên bản danh sách cảnh báo không hợp lệ');
}
export async function readAlertSet(db: mongo.Db, session: ClientSession, scope: AlertScope) {
  const s = await db.collection<PatientAlertSet>('patient_alert_sets').findOne(scope, { session });
  if (s) validateAlertSet(s, scope);
  // Imported data must not silently start at revision zero without a migration.
  if (!s && (await db.collection('patient_alerts').findOne(scope, { session })))
    throw new ClinicalError(
      'ALERT_DATA_INCONSISTENT',
      'Có cảnh báo nhưng thiếu patient_alert_sets; cần migration có kiểm soát',
    );
  return s;
}
export async function lockAlertSet(
  db: mongo.Db,
  session: ClientSession,
  scope: AlertScope,
  now: Date,
) {
  if (!session.inTransaction()) throw new Error('Alert fence requires transaction');
  const previous = await readAlertSet(db, session, scope);
  if (previous && now < previous.updatedAt)
    throw new ClinicalError('ALERT_DATA_INCONSISTENT', 'Đồng hồ cảnh báo không nhất quán');
  const s = await db
    .collection<PatientAlertSet>('patient_alert_sets')
    .findOneAndUpdate(
      scope,
      {
        $setOnInsert: { _id: new Types.ObjectId(), ...scope, revision: 0, createdAt: now },
        $inc: { lockVersion: 1 },
        $set: { updatedAt: now },
      },
      { session, upsert: true, returnDocument: 'after' },
    );
  if (!s) throw new ClinicalError('CLINICAL_UNAVAILABLE', 'Chưa khóa được phiên bản cảnh báo');
  validateAlertSet(s, scope);
  return s;
}
export async function activeAlerts(db: mongo.Db, session: ClientSession, scope: AlertScope) {
  const rows = await db
    .collection<PatientAlertDocument>('patient_alerts')
    .find({ ...scope, status: { $in: ['ACTIVE', 'VERIFIED'] } }, { session })
    .sort({ _id: 1 })
    .limit(MAX_ACTIVE_ALERTS + 1)
    .toArray();
  if (rows.length > MAX_ACTIVE_ALERTS)
    throw new ClinicalError(
      'ALERT_LIMIT_REACHED',
      'Vượt giới hạn 100 cảnh báo đang mở; không cắt bỏ dữ liệu khi ký',
    );
  for (const row of rows) await validateAlert(row, scope);
  return rows;
}
export function alertReview(
  scope: AlertScope,
  revision: number,
  rows: PatientAlertDocument[],
): AlertReview {
  return {
    facilityId: scope.facilityId.toHexString(),
    patientId: scope.patientId.toHexString(),
    revision,
    activeAlerts: rows.map(alertView),
  };
}
export function canonicalAlert(a: PatientAlertDocument): unknown[] {
  return [
    a._id.toHexString(),
    a.facilityId.toHexString(),
    a.patientId.toHexString(),
    a.alertType,
    a.code,
    a.description,
    a.severity,
    a.sourceVisitId?.toHexString() ?? null,
    a.recordedBy.toHexString(),
    a.verifiedBy?.toHexString() ?? null,
    a.effectiveFrom.toISOString(),
    a.effectiveTo?.toISOString() ?? null,
    a.status,
    a.version,
    a.createdAt.toISOString(),
    a.updatedAt.toISOString(),
  ];
}
