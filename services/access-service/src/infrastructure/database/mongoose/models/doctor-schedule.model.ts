import { model, Schema, type SchemaTypeOptions, type Types } from 'mongoose';
import { catalogSchemaOptions, versionField } from './catalog-schema-options.js';
import { SCHEDULE_STATUSES, type ScheduleStatus, type WeeklyWindow, type ScheduleException } from '../../../../domain/scheduling/doctor-schedule.js';
export interface DoctorScheduleRecord {
  facilityId: Types.ObjectId; practitionerId: Types.ObjectId; specialtyId: Types.ObjectId; roomId: Types.ObjectId|null;
  validFrom: Date; validTo: Date; timeZone: string;
  weeklyWindows: WeeklyWindow[]; exceptions: ScheduleException[];
  slotDurationMinutes: number; capacityPerSlot: number; status: ScheduleStatus; version: number; createdAt: Date; updatedAt: Date;
}
function int(min: number, max: number, fallback?: number): SchemaTypeOptions<number> {
  return {type:Schema.Types.Int32,required:true,...(fallback === undefined ? {} : {default:fallback}),
    validate:{validator:(v:number)=>Number.isInteger(v)&&v>=min&&v<=max,message:`Cần số nguyên ${min}–${max}`}} as unknown as SchemaTypeOptions<number>;
}
const weekly = new Schema<WeeklyWindow>({dayOfWeek:int(1,7),startMinute:int(0,1439),endMinute:int(1,1440),mode:{type:String,required:true,enum:['IN_PERSON','ONLINE']}},{_id:false,strict:'throw'});
const exception = new Schema<ScheduleException>({date:{type:String,required:true,match:/^20\d{2}-\d{2}-\d{2}$/},
  startMinute:int(0,1439),endMinute:int(1,1440),type:{type:String,required:true,enum:['BLOCK']},reason:{type:String,required:true,minlength:1,maxlength:500}},{_id:false,strict:'throw'});
const schema = new Schema<DoctorScheduleRecord>({
  facilityId:{type:Schema.Types.ObjectId,required:true},practitionerId:{type:Schema.Types.ObjectId,required:true},specialtyId:{type:Schema.Types.ObjectId,required:true},roomId:{type:Schema.Types.ObjectId,default:null},
  validFrom:{type:Date,required:true},validTo:{type:Date,required:true},timeZone:{type:String,required:true,maxlength:100},
  weeklyWindows:{type:[weekly],required:true,validate:{validator:(v:unknown[])=>v.length>=1&&v.length<=50,message:'Cần 1–50 khoảng'}},
  exceptions:{type:[exception],required:true,default:[],validate:{validator:(v:unknown[])=>v.length<=200,message:'Tối đa 200 ngoại lệ'}},
  slotDurationMinutes:int(1,1440,30),capacityPerSlot:int(1,20,1),status:{type:String,required:true,enum:SCHEDULE_STATUSES,default:'DRAFT'},version:versionField(),
},catalogSchemaOptions('doctor_schedules'));
schema.index({facilityId:1,practitionerId:1,validFrom:1,validTo:1,status:1});
schema.index({facilityId:1,specialtyId:1,status:1,validFrom:1});
schema.index({facilityId:1,roomId:1,status:1,validFrom:1,validTo:1});
export const DoctorScheduleModel = model<DoctorScheduleRecord>('AccessDoctorSchedule',schema);
