import { canonicalOverlay } from '../../../domain/clinical-amendment-corrections.js';
import { canonicalDiagnoses } from '../../../domain/clinical-diagnosis.js';
import { canonicalAlert } from './patient-alert-data.js';
import { createHash } from 'node:crypto';
import { canonicalObservation } from './clinical-observation-graph.js';
import { DRAFT_FIELDS } from '../../../domain/clinical-record.js';
import type { ClinicalRecordVersionDocument } from './models/clinical-record-version.model.js';

// Keep this canonical v1 representation stable; reordering JSON object properties must not change the hash.
// SHA-256 detects accidental inconsistency. It is not a digital signature/certificate.
export function hashClinicalVersion(v: Omit<ClinicalRecordVersionDocument, 'contentHash'>): string {
  const canonical: unknown[] = [
    v.snapshotSchemaVersion === 4
      ? 'shms:clinical-record-snapshot:v4'
      : v.snapshotSchemaVersion === 3
        ? 'shms:clinical-record-snapshot:v3'
        : v.snapshotSchemaVersion === 2
          ? 'shms:clinical-record-snapshot:v2'
          : 'shms:clinical-record-snapshot:v1',
    v._id.toHexString(),
    v.facilityId.toHexString(),
    v.clinicalRecordId.toHexString(),
    v.visitId.toHexString(),
    v.patientId.toHexString(),
    v.versionNumber,
    DRAFT_FIELDS.map((field) => v.contentSnapshot[field]),
    v.snapshotSchemaVersion === 4 ? canonicalDiagnoses(v.diagnoses) : v.diagnoses,
    v.signedBy.toHexString(),
    v.signedAt.toISOString(),
    v.createdAt.toISOString(),
    v.amendmentOfVersionId?.toHexString() ?? null,
    v.amendmentReason,
  ];
  if (
    v.snapshotSchemaVersion === 2 ||
    v.snapshotSchemaVersion === 3 ||
    v.snapshotSchemaVersion === 4
  ) {
    if (!Array.isArray(v.observationSnapshot)) throw new Error('Missing v2 observation snapshot');
    canonical.push(
      [...v.observationSnapshot]
        .sort(
          (a, b) =>
            a.measuredAt.getTime() - b.measuredAt.getTime() ||
            a._id.toHexString().localeCompare(b._id.toHexString()),
        )
        .map(canonicalObservation),
    );
  }
  if (v.snapshotSchemaVersion === 3 || v.snapshotSchemaVersion === 4) {
    if (!Array.isArray(v.alertSnapshot)) throw new Error('Missing v3 alerts');
    canonical.push(
      v.alertRevision,
      [...v.alertSnapshot]
        .sort((a, b) => a._id.toHexString().localeCompare(b._id.toHexString()))
        .map(canonicalAlert),
    );
  }
  if(v.historicalAlertOverlay!==undefined) canonical.push('shms:historical-alert-overlay:v1',v.historicalAlertOverlay.map(canonicalOverlay));
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
