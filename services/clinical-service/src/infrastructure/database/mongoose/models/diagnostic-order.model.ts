import { Schema, model, Types } from 'mongoose';
import { parseDiagnosticSnapshot, type DiagnosticOrderSnapshot } from '@shms/diagnostic-events';
export interface DiagnosticOrderDocument {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  visitId: Types.ObjectId;
  patientId: Types.ObjectId;
  clinicalRecordId: Types.ObjectId;
  sourceDraftId: Types.ObjectId;
  sourceDraftVersion: number;
  status: 'ISSUED';
  version: 0;
  eventId: string;
  snapshot: DiagnosticOrderSnapshot;
  contentHash: string;
  reason: string;
  issuedAt: Date;
  createdAt: Date;
}
const schema = new Schema<DiagnosticOrderDocument>(
  {
    facilityId: { type: Schema.Types.ObjectId, required: true },
    visitId: { type: Schema.Types.ObjectId, required: true },
    patientId: { type: Schema.Types.ObjectId, required: true },
    clinicalRecordId: { type: Schema.Types.ObjectId, required: true },
    sourceDraftId: { type: Schema.Types.ObjectId, required: true },
    sourceDraftVersion: {
      type: Number,
      required: true,
      min: 0,
      max: 2147483646,
      validate: Number.isSafeInteger,
    },
    status: { type: String, enum: ['ISSUED'], required: true },
    version: { type: Number, enum: [0], required: true },
    eventId: {
      type: String,
      required: true,
      match: /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
    },
    snapshot: {
      type: Schema.Types.Mixed,
      required: true,
      validate: (v: unknown) => {
        try {
          parseDiagnosticSnapshot(v);
          return true;
        } catch {
          return false;
        }
      },
    },
    contentHash: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
    reason: { type: String, required: true, maxlength: 1000 },
    issuedAt: { type: Date, required: true },
    createdAt: { type: Date, required: true },
  },
  {
    collection: 'diagnostic_orders',
    strict: 'throw',
    versionKey: false,
    autoCreate: false,
    autoIndex: false,
    bufferCommands: false,
  },
);
schema.index(
  { sourceDraftId: 1, sourceDraftVersion: 1 },
  { unique: true, name: 'diagnostic_order_once_per_draft_version' },
);
schema.index({ eventId: 1 }, { unique: true });
schema.index({ facilityId: 1, visitId: 1, issuedAt: -1, _id: -1 });
schema.index({ facilityId: 1, visitId: 1, status: 1 });
export const DiagnosticOrderModel = model<DiagnosticOrderDocument>('DiagnosticOrder', schema);
