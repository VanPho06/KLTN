import { Schema, model, type SchemaTypeOptions, type Types } from 'mongoose';
import { catalogSchemaOptions, versionField } from './catalog-schema-options.js';
import { SLOT_STATUSES, validateSlotCounters, type SlotStatus } from '../../../../domain/scheduling/appointment-slot.js';
import type { ScheduleMode } from '../../../../domain/scheduling/doctor-schedule.js';
export interface AppointmentSlotRecord {
  facilityId: Types.ObjectId; scheduleId: Types.ObjectId; scheduleVersion: number;
  practitionerId: Types.ObjectId; specialtyId: Types.ObjectId; roomId: Types.ObjectId|null; mode: ScheduleMode;
  startAt: Date; endAt: Date; capacity: number; reservedCount: number; status: SlotStatus;
  version: number; createdAt: Date; updatedAt: Date;
}
function int(min: number,max: number,fallback?: number): SchemaTypeOptions<number> {
  return {type:Schema.Types.Int32,required:true,...(fallback===undefined?{}:{default:fallback}),
    validate:{validator:(v:number)=>Number.isInteger(v)&&v>=min&&v<=max,message:`Cần số nguyên ${min}–${max}`}} as unknown as SchemaTypeOptions<number>;
}
const schema=new Schema<AppointmentSlotRecord>({
  facilityId:{type:Schema.Types.ObjectId,required:true},scheduleId:{type:Schema.Types.ObjectId,required:true},scheduleVersion:int(0,2147483647),
  practitionerId:{type:Schema.Types.ObjectId,required:true},specialtyId:{type:Schema.Types.ObjectId,required:true},roomId:{type:Schema.Types.ObjectId,default:null},
  mode:{type:String,required:true,enum:['IN_PERSON','ONLINE']},startAt:{type:Date,required:true},endAt:{type:Date,required:true},
  capacity:int(1,20,1),reservedCount:int(0,20,0),status:{type:String,required:true,enum:SLOT_STATUSES,default:'OPEN'},version:versionField(),
},catalogSchemaOptions('appointment_slots'));
schema.pre('validate',function(){
  if (!(this.startAt<this.endAt)) this.invalidate('endAt','endAt phải lớn hơn startAt');
  if ((this.mode==='IN_PERSON'&&!this.roomId)||(this.mode==='ONLINE'&&this.roomId!==null)) this.invalidate('roomId','Phòng phải phù hợp mode');
  try {validateSlotCounters(this.capacity,this.reservedCount,this.status);}
  catch(e){this.invalidate('reservedCount',e instanceof Error?e.message:'Bộ đếm slot không hợp lệ');}
});
schema.index({facilityId:1,practitionerId:1,startAt:1,endAt:1},{unique:true});
schema.index({facilityId:1,specialtyId:1,startAt:1,status:1});
schema.index({facilityId:1,roomId:1,startAt:1,endAt:1,status:1});
schema.index({facilityId:1,scheduleId:1,startAt:1});
export const AppointmentSlotModel=model<AppointmentSlotRecord>('AccessAppointmentSlot',schema);
