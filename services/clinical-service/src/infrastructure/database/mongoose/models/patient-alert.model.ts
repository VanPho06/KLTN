import { Schema, model, Types, type SchemaTypeOptions } from 'mongoose';
import {
  ALERT_TYPES,
  ALERT_STATUSES,
  ALERT_SEVERITIES,
  alertContent,
  isOpenAlert,
  type AlertContent,
  type AlertStatus,
} from '../../../../domain/patient-alert.js';
export interface PatientAlertDocument extends AlertContent {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  patientId: Types.ObjectId;
  sourceVisitId: Types.ObjectId | null;
  recordedBy: Types.ObjectId;
  verifiedBy: Types.ObjectId | null;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  status: AlertStatus;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}
const oid = { type: Schema.Types.ObjectId, required: true };
export const patientAlertSchema = new Schema<PatientAlertDocument>(
  {
    facilityId: oid,
    patientId: oid,
    sourceVisitId: { type: Schema.Types.ObjectId, default: null },
    recordedBy: oid,
    verifiedBy: { type: Schema.Types.ObjectId, default: null },
    alertType: { type: String, required: true, enum: ALERT_TYPES },
    code: { type: String, default: null, maxlength: 100 },
    description: { type: String, required: true, maxlength: 2000 },
    severity: { type: String, required: true, enum: ALERT_SEVERITIES },
    status: { type: String, required: true, enum: ALERT_STATUSES },
    effectiveFrom: { type: Date, required: true },
    effectiveTo: { type: Date, default: null },
    version: {
      type: Schema.Types.Int32,
      required: true,
      validate: { validator: (v: number) => Number.isSafeInteger(v) && v >= 0 && v <= 2147483647 },
    } as unknown as SchemaTypeOptions<number>,
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  {
    collection: 'patient_alerts',
    versionKey: false,
    strict: 'throw',
    autoCreate: false,
    autoIndex: false,
    bufferCommands: false,
  },
);
patientAlertSchema.pre('validate', function () {
  try {
    alertContent(this);
  } catch {
    this.invalidate('description', 'Nội dung cảnh báo không hợp lệ');
  }
  if (this.status === 'VERIFIED' && !this.verifiedBy)
    this.invalidate('verifiedBy', 'Cần bác sĩ xác minh');
  if (this.status === 'ACTIVE' && this.verifiedBy !== null)
    this.invalidate('verifiedBy', 'Nội dung chưa xác minh phải có verifiedBy=null');
  if (isOpenAlert(this.status) && this.effectiveTo !== null)
    this.invalidate('effectiveTo', 'Cảnh báo đang mở chưa có ngày kết thúc');
  if (this.status === 'RESOLVED' && !this.effectiveTo)
    this.invalidate('effectiveTo', 'Cần thời điểm kết thúc');
  if (this.effectiveTo && this.effectiveTo <= this.effectiveFrom)
    this.invalidate('effectiveTo', 'Phải sau effectiveFrom');
  if (
    this.updatedAt < this.createdAt ||
    this.effectiveFrom > this.updatedAt ||
    (this.effectiveTo && this.effectiveTo > this.updatedAt)
  )
    this.invalidate('updatedAt', 'Mốc thời gian không nhất quán');
});
patientAlertSchema.index({ facilityId: 1, patientId: 1, status: 1, severity: -1 });
patientAlertSchema.index({ facilityId: 1, patientId: 1, alertType: 1, code: 1 });
patientAlertSchema.index({ facilityId: 1, patientId: 1, updatedAt: -1, _id: -1 });
export const PatientAlertModel = model<PatientAlertDocument>('PatientAlert', patientAlertSchema);
