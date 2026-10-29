import { Schema, Types, model, type InferSchemaType } from 'mongoose';
import { CATALOG_STATUSES, CatalogStatus } from '../../../../domain/catalog/catalog.constants.js';
import { catalogSchemaOptions, versionField } from './catalog-schema-options.js';
// Kiểu document lưu trữ, không phải domain entity.
export interface SpecialtyRecord {
  facilityId: Types.ObjectId; 
  specialtyCode: string; 
  name: string;
  departmentId: Types.ObjectId; 
  description: string | null; 
  status: CatalogStatus;
  version: number; 
  createdAt: Date; 
  updatedAt: Date;
}
const specialtySchema = new Schema({
  facilityId: { type: Schema.Types.ObjectId, required: true },
  specialtyCode: { type: String, required: true, trim: true },
  name: { type: String, required: true, trim: true, minlength: 1, maxlength: 150 },
  departmentId: { type: Schema.Types.ObjectId, required: true },
  description: { type: String, trim: true, default: null },
  status: { type: String, enum: CATALOG_STATUSES, required: true, default: 'ACTIVE' },
  version: versionField(),
}, catalogSchemaOptions('specialties'));
specialtySchema.index({ facilityId: 1, specialtyCode: 1 }, { unique: true });
specialtySchema.index({ facilityId: 1, departmentId: 1, status: 1 });
export const SpecialtyModel = model<SpecialtyRecord>('AccessSpecialty', specialtySchema);
