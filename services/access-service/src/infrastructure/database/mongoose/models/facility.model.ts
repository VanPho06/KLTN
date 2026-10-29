import { Schema, model, type InferSchemaType } from 'mongoose';
import { CATALOG_STATUSES, CatalogStatus } from '../../../../domain/catalog/catalog.constants.js';
import { catalogSchemaOptions, versionField } from './catalog-schema-options.js';
const addressSchema = new Schema({
  line: { type: String, required: true, trim: true },
  ward: { type: String, required: true, trim: true },
  district: { type: String, required: true, trim: true },
  province: { type: String, required: true, trim: true },
  countryCode: { type: String, required: true, trim: true, uppercase: true, match: /^[A-Z]{2}$/ },
}, { _id: false, strict: 'throw' });
export interface FacilityRecord {
  facilityCode: string; name: string;
  address: { line: string; ward: string; district: string; province: string; countryCode: string };
  timezone: string; phone: string | null; status: CatalogStatus;
  version: number; createdAt: Date; updatedAt: Date;
}
const facilitySchema = new Schema({
  facilityCode: { type: String, required: true, trim: true, uppercase: true },
  name: { type: String, required: true, trim: true, minlength: 1, maxlength: 200 },
  address: { type: addressSchema, required: true },
  timezone: {
    type: String, required: true, default: 'Asia/Ho_Chi_Minh',
    validate: {
      validator(value: string) {
        try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; }
        catch { return false; }
      },
      message: 'Múi giờ không hợp lệ',
    },
  },
  phone: { type: String, trim: true, default: null },
  status: { type: String, enum: CATALOG_STATUSES, required: true, default: 'ACTIVE' },
  version: versionField(),
}, catalogSchemaOptions('facilities'));
// Giữ tên mặc định để tương thích seed facility của IAM trước đây.
facilitySchema.index({ facilityCode: 1 }, { unique: true });
facilitySchema.index({ status: 1, name: 1 });

export const FacilityModel = model<FacilityRecord>('AccessFacility', facilitySchema);
