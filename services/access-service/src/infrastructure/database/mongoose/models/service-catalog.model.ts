import { Schema, model, type Types, type SchemaTypeOptions } from 'mongoose';
import { SERVICE_TYPES, serviceNeedsSpecialty, isServiceRoomPolicyValid, type ServiceType } from '../../../../domain/catalog/service-catalog.policy.js';
import { CATALOG_STATUSES, type CatalogStatus } from '../../../../domain/catalog/catalog.constants.js';
import { catalogSchemaOptions, versionField } from './catalog-schema-options.js';
export interface ServiceCatalogRecord {
  facilityId:Types.ObjectId;serviceCode:string;name:string;serviceType:ServiceType;
  departmentId:Types.ObjectId | null;specialtyId:Types.ObjectId | null;
  durationMinutes:number;requiresRoom:boolean;status:CatalogStatus;
  version:number;createdAt:Date;updatedAt:Date;
}
// Typings Mongoose 9.10.1 chưa ánh xạ Schema.Types.Int32 vào number đầy đủ.
const durationField = {type:Schema.Types.Int32,required:true,default:30,
  validate:{validator:(v:number)=>Number.isInteger(v)&&v>=1&&v<=1440,message:'Thời lượng phải là số nguyên 1–1440 phút'},
} as unknown as SchemaTypeOptions<number>;
const serviceCatalogSchema = new Schema<ServiceCatalogRecord>({
  facilityId:{type:Schema.Types.ObjectId,required:true},
  serviceCode:{type:String,required:true,trim:true,uppercase:true,match:/^[A-Z0-9][A-Z0-9_-]{0,39}$/},
  name:{type:String,required:true,trim:true,minlength:1,maxlength:200},
  serviceType:{type:String,required:true,enum:SERVICE_TYPES},
  departmentId:{type:Schema.Types.ObjectId,default:null},specialtyId:{type:Schema.Types.ObjectId,default:null},
  durationMinutes:durationField,
  requiresRoom:{type:Boolean,required:true,default:true},
  status:{type:String,required:true,enum:CATALOG_STATUSES,default:'ACTIVE'},version:versionField(),
},catalogSchemaOptions('service_catalogs'));
serviceCatalogSchema.pre('validate',function(){
  if (serviceNeedsSpecialty(this.serviceType) && !this.specialtyId) this.invalidate('specialtyId','Dịch vụ đặt bác sĩ cần chuyên khoa');
  if (this.specialtyId && !this.departmentId) this.invalidate('departmentId','Dịch vụ gắn chuyên khoa phải lưu khoa tương ứng');
  if (!isServiceRoomPolicyValid(this.serviceType,this.requiresRoom)) this.invalidate('requiresRoom','TELECONSULT không yêu cầu phòng vật lý');
});
serviceCatalogSchema.index({facilityId:1,serviceCode:1},{unique:true});
serviceCatalogSchema.index({facilityId:1,serviceType:1,status:1});
// Bổ sung index phục vụ kiểm tra parent và lọc danh mục.
serviceCatalogSchema.index({facilityId:1,departmentId:1,status:1});
serviceCatalogSchema.index({facilityId:1,specialtyId:1,status:1});
export const ServiceCatalogModel = model<ServiceCatalogRecord>('AccessServiceCatalog',serviceCatalogSchema);
