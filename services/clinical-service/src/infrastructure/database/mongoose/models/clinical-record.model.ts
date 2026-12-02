import { validRoomWorkflow,type RoomWorkflowState } from '../../../../domain/clinical-room-workflow.js';
import type { ClinicalDiagnosis } from '../../../../domain/clinical-diagnosis.js';
import { clinicalDiagnosisSchema, validDiagnosisDocuments } from './clinical-diagnosis.schema.js';
import { Schema, model, type Types, type SchemaTypeOptions } from 'mongoose';
import {
  RECORD_STATUSES,
  type RecordStatus,
  type DraftContent,
} from '../../../../domain/clinical-record.js';
export interface ClinicalRecordDocument {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  visitId: Types.ObjectId;
  patientId: Types.ObjectId;
  roomWorkflow?: RoomWorkflowState;
  draftDiagnoses?: ClinicalDiagnosis[];
  draftContent: DraftContent;
  status: RecordStatus;
  latestSignedVersionId: Types.ObjectId | null;
  signedAt: Date | null;
  signedBy: Types.ObjectId | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}
const text = { type: String, default: '', maxlength: 4000 };
const draft = new Schema(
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
const version = {
  type: Schema.Types.Int32,
  required: true,
  default: 0,
  validate: { validator: (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 2147483647 },
} as unknown as SchemaTypeOptions<number>;
const schema = new Schema<ClinicalRecordDocument>(
  {
    facilityId: { type: Schema.Types.ObjectId, required: true },
    visitId: { type: Schema.Types.ObjectId, required: true },
    patientId: { type: Schema.Types.ObjectId, required: true },
    draftDiagnoses: {
      type: [clinicalDiagnosisSchema],
      default: undefined,
      validate: { validator: validDiagnosisDocuments, message: 'Danh sách chẩn đoán không hợp lệ' },
    },
    roomWorkflow: {type:Schema.Types.Mixed,default:undefined,validate:{validator:validRoomWorkflow,message:'Trạng thái tạm dừng không hợp lệ'}} as unknown as SchemaTypeOptions<RoomWorkflowState>,
    draftContent: { type: draft, required: true },
    status: { type: String, enum: RECORD_STATUSES, required: true },
    latestSignedVersionId: { type: Schema.Types.ObjectId, default: null },
    signedAt: { type: Date, default: null },
    signedBy: { type: Schema.Types.ObjectId, default: null },
    version,
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  {
    collection: 'clinical_records',
    versionKey: false,
    strict: 'throw',
    autoCreate: false,
    autoIndex: false,
    bufferCommands: false,
  },
);
schema.pre('validate', function () {
  const signed = this.status === 'SIGNED' || this.status === 'AMENDED';
  if (signed && (!this.latestSignedVersionId || !this.signedAt || !this.signedBy))
    this.invalidate('signedAt', 'Thiếu dữ liệu ký');
  if (!signed && (this.latestSignedVersionId || this.signedAt || this.signedBy))
    this.invalidate('status', 'Phiếu chưa ký không có mốc ký');
  if (this.updatedAt < this.createdAt)
    this.invalidate('updatedAt', 'Thời gian cập nhật không hợp lệ');
});
schema.index({ facilityId: 1, visitId: 1 }, { unique: true });
schema.index({ facilityId: 1, patientId: 1, createdAt: -1 });
schema.index({ facilityId: 1, status: 1, updatedAt: -1 });
schema.index(
  { facilityId: 1, patientId: 1, signedAt: -1, _id: -1 },
  { name: 'clinical_patient_history_order' },
);
export const ClinicalRecordModel = model<ClinicalRecordDocument>('ClinicalRecord', schema);
// SHMS Clinical Pause Resume patch: v1
