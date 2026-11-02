import { Types, type mongo, type ClientSession } from 'mongoose';
import {
  MAX_VISIT_OBSERVATIONS,
  canonicalObservationValue,
  observationValue,
  observationType,
} from '../../../domain/clinical-observation.js';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import type { ObservationView } from '../../../application/ports/clinical-observation.repository.js';
import {
  ClinicalObservationModel,
  type ClinicalObservationDocument,
} from './models/clinical-observation.model.js';
export function observationView(r: ClinicalObservationDocument): ObservationView {
  return {
    id: r._id.toHexString(),
    facilityId: r.facilityId.toHexString(),
    visitId: r.visitId.toHexString(),
    patientId: r.patientId.toHexString(),
    observationType: r.observationType,
    value: observationValue(r.observationType, r.value),
    measuredAt: r.measuredAt.toISOString(),
    recordedBy: r.recordedBy.toHexString(),
    status: r.status,
    correctionOfId: r.correctionOfId?.toHexString() ?? null,
    correctionReason: r.correctionReason,
    version: r.version,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}
export async function validateObservation(
  r: ClinicalObservationDocument,
  scope: { facilityId: Types.ObjectId; visitId: Types.ObjectId; patientId: Types.ObjectId },
) {
  try {
    for (const key of ['_id', 'facilityId', 'visitId', 'patientId', 'recordedBy'] as const)
      if (!(r[key] instanceof Types.ObjectId)) throw Error('ID');
    if (
      !r.facilityId.equals(scope.facilityId) ||
      !r.visitId.equals(scope.visitId) ||
      !r.patientId.equals(scope.patientId)
    )
      throw Error('scope');
    for (const key of ['measuredAt', 'createdAt', 'updatedAt'] as const)
      if (!(r[key] instanceof Date) || !Number.isFinite(r[key].getTime())) throw Error('time');
    if (r.correctionOfId !== null && !(r.correctionOfId instanceof Types.ObjectId))
      throw Error('correction ref');
    if (
      r.correctionReason !== null &&
      (typeof r.correctionReason !== 'string' || /[\u0000-\u001f\u007f]/.test(r.correctionReason))
    )
      throw Error('reason');
    if (r.version !== 0) throw Error('immutable version');
    observationValue(observationType(r.observationType), r.value);
    await new ClinicalObservationModel(r).validate();
  } catch {
    throw new ClinicalError(
      'OBSERVATION_DATA_INCONSISTENT',
      'Dữ liệu quan sát không hợp lệ; cần đối soát',
    );
  }
}
export async function loadObservations(
  db: mongo.Db,
  session: ClientSession,
  scope: { facilityId: Types.ObjectId; visitId: Types.ObjectId; patientId: Types.ObjectId },
) {
  const rows = await db
    .collection<ClinicalObservationDocument>('clinical_observations')
    .find({ facilityId: scope.facilityId, visitId: scope.visitId }, { session })
    .sort({ measuredAt: 1, _id: 1 })
    .limit(MAX_VISIT_OBSERVATIONS + 1)
    .toArray();
  if (rows.length > MAX_VISIT_OBSERVATIONS)
    throw new ClinicalError(
      'OBSERVATION_DATA_INCONSISTENT',
      'Số quan sát vượt giới hạn; không được cắt bỏ khi ký',
    );
  // Validate raw BSON before dereferencing IDs. Mongoose casts/defaults must not hide bad history.
  for (const row of rows) await validateObservation(row, scope);
  const byId = new Map(rows.map((r) => [r._id.toHexString(), r])),
    replaced = new Set<string>();
  if (byId.size !== rows.length)
    throw new ClinicalError('OBSERVATION_DATA_INCONSISTENT', 'Trùng ID quan sát');
  for (const row of rows) {
    if (row.correctionOfId) {
      const parent = byId.get(row.correctionOfId.toHexString());
      if (
        !parent ||
        parent.status === 'ENTERED_IN_ERROR' ||
        parent.observationType !== row.observationType ||
        parent.createdAt > row.createdAt ||
        replaced.has(parent._id.toHexString())
      )
        throw new ClinicalError('OBSERVATION_DATA_INCONSISTENT', 'Chuỗi đính chính không hợp lệ');
      replaced.add(parent._id.toHexString());
      const seen = new Set([row._id.toHexString()]);
      let ancestor: ClinicalObservationDocument | undefined = parent;
      while (ancestor) {
        if (seen.has(ancestor._id.toHexString()))
          throw new ClinicalError('OBSERVATION_DATA_INCONSISTENT', 'Chuỗi đính chính có vòng lặp');
        seen.add(ancestor._id.toHexString());
        ancestor = ancestor.correctionOfId
          ? byId.get(ancestor.correctionOfId.toHexString())
          : undefined;
      }
    }
  }
  return {
    rows,
    current: rows.filter(
      (r) => r.status !== 'ENTERED_IN_ERROR' && !replaced.has(r._id.toHexString()),
    ),
    replaced,
  };
}
export function canonicalObservation(r: ClinicalObservationDocument): unknown[] {
  return [
    r._id.toHexString(),
    r.facilityId.toHexString(),
    r.visitId.toHexString(),
    r.patientId.toHexString(),
    r.observationType,
    canonicalObservationValue(r.value),
    r.measuredAt.toISOString(),
    r.recordedBy.toHexString(),
    r.status,
    r.correctionOfId?.toHexString() ?? null,
    r.correctionReason,
    r.version,
    r.createdAt.toISOString(),
    r.updatedAt.toISOString(),
  ];
}
