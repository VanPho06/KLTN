import { validateHistoricalAlertOverlay, type HistoricalAlertOverlay } from '../../../../domain/clinical-amendment-corrections.js';
import type { ClinicalDiagnosis } from '../../../../domain/clinical-diagnosis.js';
import { clinicalDiagnosisSchema, validDiagnosisDocuments } from './clinical-diagnosis.schema.js';
import { patientAlertSchema, type PatientAlertDocument } from './patient-alert.model.js';
import { validateAlert } from '../patient-alert-data.js';
import { MAX_ACTIVE_ALERTS, isOpenAlert } from '../../../../domain/patient-alert.js';
import { Schema, model, type Types, type SchemaTypeOptions } from 'mongoose';
import {
  clinicalObservationSchema,
  type ClinicalObservationDocument,
} from './clinical-observation.model.js';
import { validateObservation } from '../clinical-observation-graph.js';
import { MAX_VISIT_OBSERVATIONS } from '../../../../domain/clinical-observation.js';
import type { DraftContent } from '../../../../domain/clinical-record.js';

export interface ClinicalRecordVersionDocument {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  clinicalRecordId: Types.ObjectId;
  visitId: Types.ObjectId;
  patientId: Types.ObjectId;
  versionNumber: number;
  contentSnapshot: DraftContent;
  diagnoses: ClinicalDiagnosis[];
  snapshotSchemaVersion?: 2 | 3 | 4;
  alertRevision?: number;
  alertSnapshot?: PatientAlertDocument[];
  historicalAlertOverlay?: HistoricalAlertOverlay[];
  observationSnapshot?: ClinicalObservationDocument[];
  signedBy: Types.ObjectId;
  signedAt: Date;
  amendmentOfVersionId: Types.ObjectId | null;
  amendmentReason: string | null;
  contentHash: string;
  createdAt: Date;
}

const text = { type: String, default: '', maxlength: 4000 };
const content = new Schema(
  {
    chiefComplaint: text,
    history: text,
    examination: text,
    assessment: text,
    plan: text,
    followUp: text,
  },
  { _id: false, strict: 'throw' },
);
const positiveVersion = {
  type: Schema.Types.Int32,
  required: true,
  validate: { validator: (v: number) => Number.isSafeInteger(v) && v >= 1 && v <= 2147483647 },
} as unknown as SchemaTypeOptions<number>;

const snapshotObservation = clinicalObservationSchema.clone();
snapshotObservation.clearIndexes(); // No source collection/unique indexes under the snapshot array.
const snapshotAlert = patientAlertSchema.clone();
snapshotAlert.clearIndexes();
const schema = new Schema<ClinicalRecordVersionDocument>(
  {
    facilityId: { type: Schema.Types.ObjectId, required: true },
    clinicalRecordId: { type: Schema.Types.ObjectId, required: true },
    visitId: { type: Schema.Types.ObjectId, required: true },
    patientId: { type: Schema.Types.ObjectId, required: true },
    versionNumber: positiveVersion,
    contentSnapshot: { type: content, required: true },
    // v4 requires a structured primary diagnosis; v1–v3 preserve their empty legacy array.
    diagnoses: {
      type: [clinicalDiagnosisSchema],
      default: [],
      required: true,
      validate: {
        validator: validDiagnosisDocuments,
        message: 'Snapshot v4 cần chẩn đoán chính hợp lệ; bản cũ giữ danh sách rỗng',
      },
    },
    snapshotSchemaVersion: { type: Number, enum: [2, 3, 4], default: undefined },
    observationSnapshot: { type: [snapshotObservation], default: undefined },
    alertRevision: { type: Number, default: undefined },
    alertSnapshot: { type: [snapshotAlert], default: undefined },
    historicalAlertOverlay: { type: Schema.Types.Mixed, default: undefined },
    signedBy: { type: Schema.Types.ObjectId, required: true },
    signedAt: { type: Date, required: true },
    amendmentOfVersionId: { type: Schema.Types.ObjectId, default: null },
    amendmentReason: { type: String, default: null, maxlength: 2000 },
    contentHash: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
    createdAt: { type: Date, required: true },
  },
  {
    collection: 'clinical_record_versions',
    versionKey: false,
    strict: 'throw',
    autoCreate: false,
    autoIndex: false,
    bufferCommands: false,
  },
);

schema.pre('validate', async function () {
  if (
    !Array.isArray(this.diagnoses) ||
    (this.snapshotSchemaVersion === 4 ? this.diagnoses.length === 0 : this.diagnoses.length !== 0)
  )
    this.invalidate('diagnoses', 'Snapshot v4 cần chẩn đoán chính; bản cũ giữ danh sách rỗng');
  if (this.snapshotSchemaVersion === undefined) {
    if (this.observationSnapshot !== undefined)
      this.invalidate('observationSnapshot', 'Snapshot cũ không có phần quan sát');
  } else if (
    (this.snapshotSchemaVersion !== 2 &&
      this.snapshotSchemaVersion !== 3 &&
      this.snapshotSchemaVersion !== 4) ||
    !Array.isArray(this.observationSnapshot) ||
    this.observationSnapshot.length > MAX_VISIT_OBSERVATIONS
  ) {
    this.invalidate('observationSnapshot', 'Snapshot v2 phải có danh sách tối đa 200 quan sát');
  } else {
    const seen = new Set<string>();
    for (const row of this.observationSnapshot) {
      try {
        await validateObservation(row, {
          facilityId: this.facilityId,
          visitId: this.visitId,
          patientId: this.patientId,
        });
        const id = row._id.toHexString();
        if (
          seen.has(id) ||
          row.status === 'ENTERED_IN_ERROR' ||
          row.createdAt > this.signedAt ||
          row.measuredAt.getTime() > this.signedAt.getTime() + 60000
        )
          throw Error('Invalid snapshot observation');
        seen.add(id);
      } catch {
        this.invalidate('observationSnapshot', 'Quan sát trong snapshot không hợp lệ');
      }
    }
  }
  if (this.snapshotSchemaVersion === 3 || this.snapshotSchemaVersion === 4) {
    if (
      !Number.isSafeInteger(this.alertRevision) ||
      this.alertRevision! < 0 ||
      this.alertRevision! > 2147483647 ||
      !Array.isArray(this.alertSnapshot) ||
      this.alertSnapshot.length > MAX_ACTIVE_ALERTS
    )
      this.invalidate('alertSnapshot', 'Snapshot v3 cần revision và danh sách cảnh báo');
    else {
      const ids = new Set<string>();
      for (const row of this.alertSnapshot) {
        try {
          await validateAlert(row, { facilityId: this.facilityId, patientId: this.patientId });
          if (
            !isOpenAlert(row.status) ||
            row.updatedAt > this.signedAt ||
            ids.has(row._id.toHexString())
          )
            throw Error('snapshot');
          ids.add(row._id.toHexString());
        } catch {
          this.invalidate('alertSnapshot', 'Cảnh báo snapshot không hợp lệ');
        }
      }
    }
  } else if (this.alertRevision !== undefined || this.alertSnapshot !== undefined)
    this.invalidate('alertSnapshot', 'Snapshot cũ không có cảnh báo');
  if (this.historicalAlertOverlay !== undefined) {
    try {
      if (this.snapshotSchemaVersion !== 4 || !this.amendmentOfVersionId || !Array.isArray(this.alertSnapshot)) throw Error('Overlay chỉ thuộc bản đính chính v4');
      validateHistoricalAlertOverlay(this.historicalAlertOverlay,this.alertSnapshot.map(a=>a._id.toHexString()),this.signedAt);
    } catch { this.invalidate('historicalAlertOverlay','Đính chính cảnh báo lịch sử không hợp lệ'); }
  }
  if (this.amendmentOfVersionId && !this.amendmentReason?.trim())
    this.invalidate('amendmentReason', 'Cần lý do đính chính');
  if (!this.amendmentOfVersionId && this.amendmentReason !== null)
    this.invalidate('amendmentReason', 'Không có phiên bản bị đính chính');
  if (this.signedAt?.getTime() !== this.createdAt?.getTime())
    this.invalidate('createdAt', 'Snapshot được tạo tại thời điểm ký');
});

schema.index({ clinicalRecordId: 1, versionNumber: 1 }, { unique: true });
schema.index({ facilityId: 1, visitId: 1, signedAt: -1 });
schema.index({ facilityId: 1, patientId: 1, signedAt: -1 });
export const ClinicalRecordVersionModel = model<ClinicalRecordVersionDocument>(
  'ClinicalRecordVersion',
  schema,
);
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
