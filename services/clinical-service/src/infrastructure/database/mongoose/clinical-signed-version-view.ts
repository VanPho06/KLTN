import { validateHistoricalAlertOverlay } from '../../../domain/clinical-amendment-corrections.js';
import { storedDiagnoses } from '../../../domain/clinical-diagnosis.js';
import { Types } from 'mongoose';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import type { SignedClinicalVersionView } from '../../../application/ports/clinical-signing.repository.js';
import type { ClinicalRecordDocument } from './models/clinical-record.model.js';
import {
  ClinicalRecordVersionModel,
  type ClinicalRecordVersionDocument,
} from './models/clinical-record-version.model.js';
import { DRAFT_FIELDS } from '../../../domain/clinical-record.js';
import { validateAlert, alertView } from './patient-alert-data.js';
import { validateObservation, observationView } from './clinical-observation-graph.js';
import { hashClinicalVersion } from './clinical-content-hash.js';

async function validateAndMapSignedVersion(
  version: ClinicalRecordVersionDocument,
  record: ClinicalRecordDocument,
  requireLatest: boolean,
): Promise<SignedClinicalVersionView> {
  try {
    // Raw identities/content are checked before schema casts/defaults.
    for (const field of [
      '_id',
      'facilityId',
      'clinicalRecordId',
      'visitId',
      'patientId',
      'signedBy',
    ] as const)
      if (!(version[field] instanceof Types.ObjectId)) throw Error('Invalid raw ID');
    if (
      (requireLatest && !record.latestSignedVersionId?.equals(version._id)) ||
      !record._id.equals(version.clinicalRecordId) ||
      !record.facilityId.equals(version.facilityId) ||
      !record.patientId.equals(version.patientId) ||
      !record.visitId.equals(version.visitId) ||
      !['SIGNED', 'AMENDED'].includes(record.status)
    )
      throw Error('Invalid snapshot link');
    for (const field of DRAFT_FIELDS) {
      const text = version.contentSnapshot?.[field];
      if (
        typeof text !== 'string' ||
        text.length > 4000 ||
        /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)
      )
        throw Error('Invalid raw content');
    }
    if (
      !Number.isSafeInteger(version.versionNumber) ||
      version.versionNumber < 1 ||
      !(version.signedAt instanceof Date) ||
      !(version.createdAt instanceof Date)
    )
      throw Error('Invalid version metadata');
    // Check the raw discriminator before Mongoose can cast "2" to 2.
    if (
      version.snapshotSchemaVersion !== undefined &&
      version.snapshotSchemaVersion !== 2 &&
      version.snapshotSchemaVersion !== 3 &&
      version.snapshotSchemaVersion !== 4
    )
      throw new Error('Invalid snapshot schema version');
    if (version.snapshotSchemaVersion === undefined && version.observationSnapshot !== undefined)
      throw new Error('Unexpected observations on legacy snapshot');
    if (
      version.snapshotSchemaVersion === 2 ||
      version.snapshotSchemaVersion === 3 ||
      version.snapshotSchemaVersion === 4
    ) {
      if (!Array.isArray(version.observationSnapshot))
        throw new Error('Missing observation snapshot');
      for (const row of version.observationSnapshot) {
        await validateObservation(row, {
          facilityId: record.facilityId,
          visitId: record.visitId,
          patientId: record.patientId,
        });
      }
    }
    if (version.snapshotSchemaVersion === 3 || version.snapshotSchemaVersion === 4) {
      if (
        !Number.isSafeInteger(version.alertRevision) ||
        version.alertRevision! < 0 ||
        version.alertRevision! > 2147483647 ||
        !Array.isArray(version.alertSnapshot)
      )
        throw new Error('Invalid v3 alerts');
      for (const row of version.alertSnapshot)
        await validateAlert(row, { facilityId: record.facilityId, patientId: record.patientId });
    } else if (version.alertRevision !== undefined || version.alertSnapshot !== undefined)
      throw new Error('Unexpected alerts on legacy snapshot');
    if(version.historicalAlertOverlay!==undefined){
      if(version.snapshotSchemaVersion!==4 || !version.amendmentOfVersionId || !Array.isArray(version.alertSnapshot))throw Error('Unexpected historical overlay');
      validateHistoricalAlertOverlay(version.historicalAlertOverlay,version.alertSnapshot.map(a=>a._id.toHexString()),version.signedAt);
    }
    await new ClinicalRecordVersionModel(version).validate();
    if (
      !Array.isArray(version.diagnoses) ||
      (version.snapshotSchemaVersion === 4
        ? storedDiagnoses(version.diagnoses).length === 0
        : version.diagnoses.length !== 0) ||
      (requireLatest && version.signedBy.toHexString() !== record.signedBy?.toHexString()) ||
      (requireLatest && version.signedAt.getTime() !== record.signedAt?.getTime()) ||
      hashClinicalVersion(version) !== version.contentHash
    )
      throw new Error('Snapshot integrity mismatch');
  } catch {
    throw new ClinicalError(
      'SIGNED_VERSION_INTEGRITY_ERROR',
      'Snapshot đã ký không vượt qua kiểm tra toàn vẹn',
    );
  }
  return {
    id: version._id.toHexString(),
    facilityId: version.facilityId.toHexString(),
    clinicalRecordId: version.clinicalRecordId.toHexString(),
    visitId: version.visitId.toHexString(),
    patientId: version.patientId.toHexString(),
    versionNumber: version.versionNumber,
    contentSnapshot: {
      chiefComplaint: version.contentSnapshot.chiefComplaint,
      history: version.contentSnapshot.history,
      examination: version.contentSnapshot.examination,
      assessment: version.contentSnapshot.assessment,
      plan: version.contentSnapshot.plan,
      followUp: version.contentSnapshot.followUp,
    },
    diagnoses: version.snapshotSchemaVersion === 4 ? storedDiagnoses(version.diagnoses) : [],
    snapshotSchemaVersion: version.snapshotSchemaVersion ?? 1,
    alertRevision:
      version.snapshotSchemaVersion === 3 || version.snapshotSchemaVersion === 4
        ? version.alertRevision!
        : null,
    alertSnapshot:
      version.snapshotSchemaVersion === 3 || version.snapshotSchemaVersion === 4
        ? version.alertSnapshot!.map(alertView)
        : null,
    observationSnapshot:
      version.snapshotSchemaVersion === 2 ||
      version.snapshotSchemaVersion === 3 ||
      version.snapshotSchemaVersion === 4
        ? version.observationSnapshot!.map(observationView)
        : null,
    ...(version.historicalAlertOverlay!==undefined?{historicalAlertOverlay:version.historicalAlertOverlay}:{}),
    signedBy: version.signedBy.toHexString(),
    signedAt: version.signedAt.toISOString(),
    createdAt: version.createdAt.toISOString(),
    amendmentOfVersionId: version.amendmentOfVersionId?.toHexString() ?? null,
    amendmentReason: version.amendmentReason,
    contentHash: version.contentHash,
  };
}

// Latest readers retain their pointer, timestamp and signer checks.
export function validateAndMapLatestSignedVersion(
  version: ClinicalRecordVersionDocument,
  record: ClinicalRecordDocument,
): Promise<SignedClinicalVersionView> {
  return validateAndMapSignedVersion(version, record, true);
}
// Only for an authorized history repository; it must verify chain position separately.
export function validateAndMapHistoricalSignedVersion(
  version: ClinicalRecordVersionDocument,
  record: ClinicalRecordDocument,
): Promise<SignedClinicalVersionView> {
  return validateAndMapSignedVersion(version, record, false);
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
