import { Schema, Types, model, type InferSchemaType } from 'mongoose';
import { CATALOG_STATUSES, CatalogStatus } from '../../../../domain/catalog/catalog.constants.js';
import { catalogSchemaOptions, versionField } from './catalog-schema-options.js';
export interface DepartmentRecord {
  facilityId: Types.ObjectId; 
  departmentCode: string; 
  name: string;
  description: string | null; 
  status: CatalogStatus;
  version: number; 
  createdAt: Date; 
  updatedAt: Date;
}
const departmentSchema = new Schema({
  facilityId: { type: Schema.Types.ObjectId, required: true },
  departmentCode: { type: String, required: true, trim: true },
  name: { type: String, required: true, trim: true, minlength: 1, maxlength: 150 },
  description: { type: String, trim: true, maxlength: 1000, default: null },
  status: { type: String, enum: CATALOG_STATUSES, required: true, default: 'ACTIVE' },
  version: versionField(),
}, catalogSchemaOptions('departments'));

departmentSchema.index({ facilityId: 1, departmentCode: 1 }, { unique: true });
departmentSchema.index({ facilityId: 1, status: 1, name: 1 });

export const DepartmentModel = model<DepartmentRecord>('AccessDepartment', departmentSchema);
