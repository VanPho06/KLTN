import { Schema,model,type Types } from 'mongoose';
import { catalogSchemaOptions,versionField } from './catalog-schema-options.js';
import { QUEUE_STATUSES,queueState,roomQueueId,ticketDisplay,type QueueStatus } from '../../../../domain/queue/queue-entry.js';
import { dateNumber } from '../../../../domain/scheduling/doctor-schedule.js';
export interface QueueEntryRecord {
  _id:Types.ObjectId;facilityId:Types.ObjectId;visitId:Types.ObjectId;visitCode:string;patientId:Types.ObjectId;
  roomId:Types.ObjectId;doctorId:Types.ObjectId;queueId:string;serviceDate:string;timeZone:string;
  roomCodeSnapshot:string;roomNameSnapshot:string;ticketNumber:number;displayCode:string;
  priorityClass:'NORMAL';status:QueueStatus;active:boolean;serving:boolean;
  checkedInAt:Date;calledAt:Date|null;inServiceAt:Date|null;completedAt:Date|null;absentAt:Date|null;
  callCount:number;version:number;createdAt:Date;updatedAt:Date;
}
const id={type:Schema.Types.ObjectId,required:true};
const integer=(min:number)=>({...versionField(),validate:{validator:(value:number)=>Number.isSafeInteger(value)&&value>=min&&value<=2147483646,message:'Giá trị phải là số nguyên trong giới hạn Int32'}});
const schema=new Schema<QueueEntryRecord>({
  facilityId:id,visitId:id,patientId:id,roomId:id,doctorId:id,visitCode:{type:String,required:true},
  queueId:{type:String,required:true},serviceDate:{type:String,required:true,match:/^\d{4}-\d{2}-\d{2}$/},timeZone:{type:String,required:true},
  roomCodeSnapshot:{type:String,required:true},roomNameSnapshot:{type:String,required:true},ticketNumber:integer(1),displayCode:{type:String,required:true},
  priorityClass:{type:String,required:true,enum:['NORMAL']},status:{type:String,required:true,enum:QUEUE_STATUSES},active:{type:Boolean,required:true},serving:{type:Boolean,required:true},
  checkedInAt:{type:Date,required:true},calledAt:{type:Date,default:null},inServiceAt:{type:Date,default:null},completedAt:{type:Date,default:null},absentAt:{type:Date,default:null},
  callCount:integer(0),version:versionField(),
},catalogSchemaOptions('queue_entries'));
schema.pre('validate',function(){
  const state=queueState(this.status);
  if(this.roomId && this.queueId!==roomQueueId(this.roomId.toHexString()))this.invalidate('queueId','Hàng đợi phải khớp phòng');
  if(this.displayCode!==ticketDisplay(this.roomCodeSnapshot,this.ticketNumber))this.invalidate('displayCode','Mã hiển thị phải khớp số đã cấp');
  try{dateNumber(this.serviceDate);new Intl.DateTimeFormat('en',{timeZone:this.timeZone});}catch{this.invalidate('serviceDate','Ngày/múi giờ không hợp lệ');}
  if(this.active!==state.active||this.serving!==state.serving)this.invalidate('status','Cờ active/serving phải khớp trạng thái');
  if(['CALLED','IN_SERVICE','DONE','ABSENT'].includes(this.status)&&(!this.calledAt||this.callCount<1))this.invalidate('calledAt','Thiếu thông tin gọi');
  if(['IN_SERVICE','DONE'].includes(this.status)&&!this.inServiceAt)this.invalidate('inServiceAt','Thiếu mốc bắt đầu phục vụ');
  if(this.status==='DONE'&&!this.completedAt)this.invalidate('completedAt','Thiếu mốc kết thúc');
  if(this.status==='ABSENT'&&!this.absentAt)this.invalidate('absentAt','Thiếu mốc vắng mặt');
});
schema.index({facilityId:1,visitId:1,active:1},{unique:true,partialFilterExpression:{active:true}});
schema.index({facilityId:1,serviceDate:1,queueId:1,ticketNumber:1},{unique:true});
schema.index({facilityId:1,serviceDate:1,queueId:1,serving:1},{unique:true,partialFilterExpression:{serving:true}});
schema.index({facilityId:1,serviceDate:1,doctorId:1,status:1},{unique:true,partialFilterExpression:{status:'IN_SERVICE'}});
schema.index({facilityId:1,serviceDate:1,queueId:1,status:1,ticketNumber:1});
schema.index({facilityId:1,visitId:1,createdAt:-1,_id:-1});
export const QueueEntryModel=model<QueueEntryRecord>('AccessQueueEntry',schema);
