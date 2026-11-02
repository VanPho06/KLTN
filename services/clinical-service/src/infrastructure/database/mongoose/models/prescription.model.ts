import { patientAlertSchema, type PatientAlertDocument } from './patient-alert.model.js';
import { clinicalDiagnosisSchema } from './clinical-diagnosis.schema.js';
import type { ClinicalDiagnosis } from '../../../../domain/clinical-diagnosis.js';
import { Schema, model, Types, type SchemaTypeOptions } from 'mongoose';
import type { PrescribingDrug } from '../../../../application/ports/prescribing-drug-catalog.port.js';
import type { PrescriptionItemInput } from '../../../../domain/prescription-draft.js';
export interface PrescriptionItemDocument
  extends Omit<PrescriptionItemInput, 'drugId' | 'dose' | 'prescribedQuantity'> {
  drugId: Types.ObjectId;
  dose: Types.Decimal128;
  prescribedQuantity: Types.Decimal128;
  dispensedQuantity: Types.Decimal128;
  drugSnapshot: Omit<PrescribingDrug, 'id'>;
  doseUnit: string;
  unit: string;
  route: string;
}

export interface PrescriptionSignatureDocument {
  schemaVersion: 1 | 2;
  recordVersionAtSign: number;
  visitVersionAtSign: number;
  actorAccountId: Types.ObjectId;
  patientSnapshot: { patientCode: string; fullName: string };
  diagnoses: ClinicalDiagnosis[];
  alertRevision: number;
  alertSnapshot: PatientAlertDocument[];
  contentHash: string;
}
export interface PrescriptionRevocationDocument {
  schemaVersion: 1;
  operationId: Types.ObjectId;
  actorAccountId: Types.ObjectId;
  actorStaffId: Types.ObjectId;
  recordVersionAtRevoke: number;
  visitVersionAtRevoke: number;
  signedPrescriptionVersion: number;
  contentHash: string;
}
export interface PrescriptionReplacementDocument {
  schemaVersion: 1;
  sourcePrescriptionId: Types.ObjectId;
  sourcePrescriptionVersion: number;
  sourceRevocationHash: string;
  operationId: Types.ObjectId;
  actorAccountId: Types.ObjectId;
  actorStaffId: Types.ObjectId;
  recordVersionAtCreate: number;
  visitVersionAtCreate: number;
  reason: string;
}
export interface PrescriptionDocument {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  visitId: Types.ObjectId;
  clinicalRecordId: Types.ObjectId;
  patientId: Types.ObjectId;
  doctorId: Types.ObjectId;
  prescriptionNo: string;
  status: 'DRAFT' | 'SIGNED' | 'REVOKED';
  version: number;
  demoOnly: boolean;
  items: PrescriptionItemDocument[];
  createdAt: Date;
  updatedAt: Date;
  signature?: PrescriptionSignatureDocument;
  revocation?: PrescriptionRevocationDocument;
  replacement?: PrescriptionReplacementDocument;
  signedAt: Date | null;
  signedBy: Types.ObjectId | null;
  validUntil: null;
  revokedAt: Date | null;
  revokeReason: string | null;
}
const int = {
  type: Schema.Types.Int32,
  required: true,
  validate: (v: number) => Number.isSafeInteger(v) && v >= 0 && v <= 2147483647,
} as unknown as SchemaTypeOptions<number>;
const snapshot = new Schema(
  {
    drugCode: { type: String, required: true, maxlength: 100 },
    displayName: { type: String, required: true, maxlength: 300 },
    strength: { type: String, required: true, maxlength: 100 },
    dosageForm: { type: String, required: true, maxlength: 100 },
    route: { type: String, required: true, maxlength: 100 },
    baseUnit: { type: String, required: true, maxlength: 100 },
    catalogVersion: int,
    catalogSource: { type: String, enum: ['DEMO', 'S5'], required: true },
  },
  { _id: false, strict: 'throw' },
);
const item = new Schema(
  {
    itemId: { type: String, required: true },
    drugId: { type: Schema.Types.ObjectId, required: true },
    dose: { type: Schema.Types.Decimal128, required: true },
    prescribedQuantity: { type: Schema.Types.Decimal128, required: true },
    dispensedQuantity: { type: Schema.Types.Decimal128, required: true },
    frequency: { type: String, required: true, maxlength: 200 },
    timesOfDay: { type: [String], required: true },
    durationDays: { type: Number, required: true, min: 1, max: 365 },
    instruction: { type: String, required: true, maxlength: 1000 },
    drugSnapshot: { type: snapshot, required: true },
    doseUnit: { type: String, required: true },
    unit: { type: String, required: true },
    route: { type: String, required: true },
  },
  { _id: false, strict: 'throw' },
);

const alertSnapshotSchema = patientAlertSchema.clone();
alertSnapshotSchema.clearIndexes();
const signatureSchema = new Schema(
  {
    schemaVersion: { type: Number, enum: [1, 2], required: true },
    recordVersionAtSign: int,
    visitVersionAtSign: int,
    actorAccountId: { type: Schema.Types.ObjectId, required: true },
    patientSnapshot: {
      type: new Schema(
        {
          patientCode: { type: String, required: true, maxlength: 100 },
          fullName: { type: String, required: true, maxlength: 300 },
        },
        { _id: false, strict: 'throw' },
      ),
      required: true,
    },
    diagnoses: { type: [clinicalDiagnosisSchema], required: true, default: undefined },
    alertRevision: int,
    alertSnapshot: { type: [alertSnapshotSchema], required: true, default: undefined },
    contentHash: { type: String, match: /^[a-f0-9]{64}$/, required: true },
  },
  { _id: false, strict: 'throw' },
);
const revocationSchema = new Schema(
  {
    schemaVersion: { type: Number, enum: [1], required: true },
    operationId: { type: Schema.Types.ObjectId, required: true },
    actorAccountId: { type: Schema.Types.ObjectId, required: true },
    actorStaffId: { type: Schema.Types.ObjectId, required: true },
    recordVersionAtRevoke: int,
    visitVersionAtRevoke: int,
    signedPrescriptionVersion: int,
    contentHash: { type: String, match: /^[a-f0-9]{64}$/, required: true },
  },
  { _id: false, strict: 'throw' },
);
const replacementSchema = new Schema(
  {
    schemaVersion: { type: Number, enum: [1], required: true },
    sourcePrescriptionId: { type: Schema.Types.ObjectId, required: true },
    sourcePrescriptionVersion: int,
    sourceRevocationHash: { type: String, match: /^[a-f0-9]{64}$/, required: true },
    operationId: { type: Schema.Types.ObjectId, required: true },
    actorAccountId: { type: Schema.Types.ObjectId, required: true },
    actorStaffId: { type: Schema.Types.ObjectId, required: true },
    recordVersionAtCreate: int,
    visitVersionAtCreate: int,
    reason: { type: String, required: true, maxlength: 1000 },
  },
  { _id: false, strict: 'throw' },
);
const schema = new Schema<PrescriptionDocument>(
  {
    facilityId: { type: Schema.Types.ObjectId, required: true },
    visitId: { type: Schema.Types.ObjectId, required: true },
    clinicalRecordId: { type: Schema.Types.ObjectId, required: true },
    patientId: { type: Schema.Types.ObjectId, required: true },
    doctorId: { type: Schema.Types.ObjectId, required: true },
    prescriptionNo: { type: String, required: true, match: /^RX-[A-F0-9]{24}$/ },
    status: { type: String, enum: ['DRAFT', 'SIGNED', 'REVOKED'], required: true },
    version: int,
    demoOnly: { type: Boolean, required: true },
    items: {
      type: [item],
      required: true,
      default: undefined,
      validate: (rows: unknown[]) => Array.isArray(rows) && rows.length <= 100,
    },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
    signature: { type: signatureSchema, default: undefined },
    revocation: { type: revocationSchema, default: undefined },
    replacement: { type: replacementSchema, default: undefined },
    signedAt: { type: Date, default: null },
    signedBy: { type: Schema.Types.ObjectId, default: null },
    validUntil: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    revokeReason: { type: String, default: null },
  },
  {
    collection: 'prescriptions',
    versionKey: false,
    strict: 'throw',
    autoCreate: false,
    autoIndex: false,
    bufferCommands: false,
  },
);
schema.pre('validate', function () {
  if (this.validUntil !== null) this.invalidate('validUntil', 'Chưa triển khai hết hạn toa');
  if (
    this.status !== 'REVOKED' &&
    (this.revokedAt !== null || this.revokeReason !== null || this.revocation !== undefined)
  )
    this.invalidate('status', 'Toa chưa hủy không có metadata hủy');
  if (
    this.status === 'REVOKED' &&
    (!this.revokedAt ||
      !this.revokeReason ||
      !this.revocation ||
      !this.signature ||
      !this.signedAt ||
      !this.signedBy ||
      !this.items.length)
  )
    this.invalidate('status', 'Toa hủy phải giữ dữ liệu ký và dữ liệu hủy');
  if (
    this.status === 'DRAFT' &&
    (this.signedAt !== null || this.signedBy !== null || this.signature !== undefined)
  )
    this.invalidate('status', 'Toa nháp không có dữ liệu ký');
  if (
    this.status === 'SIGNED' &&
    (!this.signedAt || !this.signedBy || !this.signature || this.items.length === 0)
  )
    this.invalidate('status', 'Toa đã ký cần chữ ký ứng dụng và dòng thuốc');
  if (this.updatedAt < this.createdAt) this.invalidate('updatedAt', 'Thời gian không hợp lệ');
});
schema.index(
  { facilityId: 1, visitId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'SIGNED' },
    name: 'prescriptions_one_signed_per_visit',
  },
);
schema.index({ facilityId: 1, prescriptionNo: 1 }, { unique: true });
schema.index(
  { facilityId: 1, visitId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'DRAFT' },
    name: 'prescriptions_one_draft_per_visit',
  },
);
schema.index({ facilityId: 1, visitId: 1, createdAt: -1 });
schema.index({ facilityId: 1, patientId: 1, signedAt: -1 });
schema.index(
  { facilityId: 1, visitId: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ['DRAFT', 'SIGNED'] } },
    name: 'prescriptions_one_current_per_visit',
  },
);
schema.index(
  { 'replacement.sourcePrescriptionId': 1 },
  {
    unique: true,
    partialFilterExpression: { 'replacement.sourcePrescriptionId': { $type: 'objectId' } },
    name: 'prescriptions_one_replacement_per_source',
  },
);
export const PrescriptionModel = model<PrescriptionDocument>('Prescription', schema);
