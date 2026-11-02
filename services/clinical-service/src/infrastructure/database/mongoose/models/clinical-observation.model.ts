import { Schema, model, Types, type SchemaTypeOptions } from 'mongoose';
import {
  observationType,
  observationValue,
  type ObservationType,
  type ObservationStatus,
  type ObservationValue,
} from '../../../../domain/clinical-observation.js';
export interface ClinicalObservationDocument {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  visitId: Types.ObjectId;
  patientId: Types.ObjectId;
  observationType: ObservationType;
  value: ObservationValue;
  measuredAt: Date;
  recordedBy: Types.ObjectId;
  status: ObservationStatus;
  correctionOfId: Types.ObjectId | null;
  correctionReason: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}
const oid = { type: Schema.Types.ObjectId, required: true };
// One immutable document per measurement/correction. No automatic timestamps on historical input.
export const clinicalObservationSchema = new Schema<ClinicalObservationDocument>(
  {
    facilityId: oid,
    visitId: oid,
    patientId: oid,
    recordedBy: oid,
    observationType: { type: String, required: true },
    value: { type: Schema.Types.Mixed, required: true },
    measuredAt: { type: Date, required: true },
    status: { type: String, required: true, enum: ['FINAL', 'CORRECTED', 'ENTERED_IN_ERROR'] },
    correctionOfId: { type: Schema.Types.ObjectId, default: null },
    correctionReason: { type: String, default: null, maxlength: 2000 },
    version: {
      type: Schema.Types.Int32,
      required: true,
      validate: { validator: (n: number) => n === 0 },
    } as unknown as SchemaTypeOptions<number>,
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  {
    collection: 'clinical_observations',
    versionKey: false,
    strict: 'throw',
    autoCreate: false,
    autoIndex: false,
    bufferCommands: false,
  },
);
clinicalObservationSchema.pre('validate', function () {
  try {
    observationValue(observationType(this.observationType), this.value);
  } catch {
    this.invalidate('value', 'Loại/giá trị/đơn vị không hợp lệ');
  }
  if (this.status === 'FINAL' && (this.correctionOfId !== null || this.correctionReason !== null))
    this.invalidate('correctionOfId', 'Quan sát gốc không có tham chiếu sửa');
  if (
    this.status !== 'FINAL' &&
    (!this.correctionOfId || !this.correctionReason || this.correctionReason.trim().length < 5)
  )
    this.invalidate('correctionReason', 'Sửa/hủy cần tham chiếu và lý do');
  if (this.correctionOfId?.equals(this._id))
    this.invalidate('correctionOfId', 'Không tự tham chiếu');
  if (this.createdAt?.getTime() !== this.updatedAt?.getTime())
    this.invalidate('updatedAt', 'Quan sát được lưu append-only');
});
clinicalObservationSchema.index({ facilityId: 1, visitId: 1, measuredAt: 1 });
clinicalObservationSchema.index({
  facilityId: 1,
  patientId: 1,
  observationType: 1,
  measuredAt: -1,
});
clinicalObservationSchema.index(
  { facilityId: 1, correctionOfId: 1 },
  { unique: true, partialFilterExpression: { correctionOfId: { $type: 'objectId' } } },
);
export const ClinicalObservationModel = model<ClinicalObservationDocument>(
  'ClinicalObservation',
  clinicalObservationSchema,
);
