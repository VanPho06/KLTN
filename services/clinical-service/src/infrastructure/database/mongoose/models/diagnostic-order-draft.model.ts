import { Schema, model, Types } from 'mongoose';
import type { DiagnosticItemView } from '../../../../application/ports/diagnostic-draft.repository.js';
export interface DiagnosticDraftDocument {
  _id: Types.ObjectId;
  facilityId: Types.ObjectId;
  visitId: Types.ObjectId;
  clinicalRecordId: Types.ObjectId;
  patientId: Types.ObjectId;
  doctorId: Types.ObjectId;
  status: 'DRAFT';
  version: number;
  items: (Omit<DiagnosticItemView, 'serviceId'> & { serviceId: Types.ObjectId })[];
  createdAt: Date;
  updatedAt: Date;
}
const integer = {
  type: Number,
  required: true,
  min: 0,
  max: 2147483647,
  validate: Number.isSafeInteger,
};
const snapshot = new Schema(
  {
    serviceCode: { type: String, required: true, match: /^[A-Z0-9][A-Z0-9_-]{0,39}$/ },
    name: { type: String, required: true, maxlength: 200 },
    serviceType: { type: String, required: true, enum: ['LAB', 'IMAGING'] },
    version: integer,
    source: { type: String, required: true, enum: ['S2'] },
  },
  { _id: false, strict: 'throw' },
);
const item = new Schema(
  {
    itemId: {
      type: String,
      required: true,
      match: /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
    },
    serviceId: { type: Schema.Types.ObjectId, required: true },
    priority: { type: String, required: true, enum: ['ROUTINE', 'URGENT'] },
    clinicalIndication: { type: String, required: true, maxlength: 1000 },
    serviceSnapshot: { type: snapshot, required: true },
  },
  { _id: false, strict: 'throw' },
);
const schema = new Schema<DiagnosticDraftDocument>(
  {
    facilityId: { type: Schema.Types.ObjectId, required: true },
    visitId: { type: Schema.Types.ObjectId, required: true },
    clinicalRecordId: { type: Schema.Types.ObjectId, required: true },
    patientId: { type: Schema.Types.ObjectId, required: true },
    doctorId: { type: Schema.Types.ObjectId, required: true },
    status: { type: String, required: true, enum: ['DRAFT'] },
    version: integer,
    items: {
      type: [item],
      required: true,
      default: undefined,
      validate: (a: unknown[]) => Array.isArray(a) && a.length <= 50,
    },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  {
    collection: 'diagnostic_order_drafts',
    versionKey: false,
    strict: 'throw',
    autoCreate: false,
    autoIndex: false,
    bufferCommands: false,
  },
);
schema.index(
  { facilityId: 1, visitId: 1 },
  { unique: true, name: 'diagnostic_draft_one_per_visit' },
);
export const DiagnosticOrderDraftModel = model<DiagnosticDraftDocument>(
  'DiagnosticOrderDraft',
  schema,
);
