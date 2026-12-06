import { Schema, model, type Types } from 'mongoose';
import { catalogSchemaOptions, versionField } from './catalog-schema-options.js';
import { VISIT_STATUSES, type VisitStatus } from '../../../../domain/reception/visit.js';
export interface VisitRecord {
  facilityId:Types.ObjectId; visitCode:string; patientId:Types.ObjectId; appointmentId:Types.ObjectId|null;
  serviceId:Types.ObjectId; mode:'IN_PERSON'|'ONLINE';
  reception:{checkedInAt:Date;checkedInBy:Types.ObjectId;source:'APPOINTMENT'};
  assignment:{doctorId:Types.ObjectId;specialtyId:Types.ObjectId;departmentId:Types.ObjectId;roomId:Types.ObjectId|null};
  patientSnapshot:{patientCode:string;fullName:string;version:number};
  serviceSnapshot:{serviceCode:string;name:string;durationMinutes:number;version:number};
  timeZone:string;serviceDate:string;status:VisitStatus;
  clinicallyCompletedAt:Date|null;closedAt:Date|null;cancelledAt:Date|null;cancelReason:string|null;
  clinicalCompletion?:{eventId:string;clinicalRecordId:Types.ObjectId;signedVersionId:Types.ObjectId;doctorId:Types.ObjectId;signedAt:Date;receivedAt:Date}|null;
  version:number;createdAt:Date;updatedAt:Date;
}
const reception=new Schema({checkedInAt:{type:Date,required:true},checkedInBy:{type:Schema.Types.ObjectId,required:true},source:{type:String,required:true,enum:['APPOINTMENT']}},{_id:false,strict:'throw'});
const assignment=new Schema({doctorId:{type:Schema.Types.ObjectId,required:true},specialtyId:{type:Schema.Types.ObjectId,required:true},departmentId:{type:Schema.Types.ObjectId,required:true},roomId:{type:Schema.Types.ObjectId,default:null}},{_id:false,strict:'throw'});
const patientSnapshot=new Schema({patientCode:{type:String,required:true,maxlength:100},fullName:{type:String,required:true,maxlength:200},version:versionField()},{_id:false,strict:'throw'});
const serviceSnapshot=new Schema({serviceCode:{type:String,required:true,maxlength:40},name:{type:String,required:true,maxlength:200},durationMinutes:{type:Number,required:true,min:1,max:1440,validate:Number.isInteger},version:versionField()},{_id:false,strict:'throw'});
const clinicalCompletion=new Schema({
  eventId:{type:String,required:true},clinicalRecordId:{type:Schema.Types.ObjectId,required:true},
  signedVersionId:{type:Schema.Types.ObjectId,required:true},doctorId:{type:Schema.Types.ObjectId,required:true},
  signedAt:{type:Date,required:true},receivedAt:{type:Date,required:true},
},{_id:false,strict:'throw'});
const schema=new Schema<VisitRecord>({
  facilityId:{type:Schema.Types.ObjectId,required:true},visitCode:{type:String,required:true,maxlength:100},patientId:{type:Schema.Types.ObjectId,required:true},appointmentId:{type:Schema.Types.ObjectId,default:null},serviceId:{type:Schema.Types.ObjectId,required:true},
  mode:{type:String,required:true,enum:['IN_PERSON','ONLINE']},reception:{type:reception,required:true},assignment:{type:assignment,required:true},
  patientSnapshot:{type:patientSnapshot,required:true},serviceSnapshot:{type:serviceSnapshot,required:true},
  timeZone:{type:String,required:true},serviceDate:{type:String,required:true,match:/^\d{4}-\d{2}-\d{2}$/},status:{type:String,required:true,enum:VISIT_STATUSES},
  clinicallyCompletedAt:{type:Date,default:null},closedAt:{type:Date,default:null},cancelledAt:{type:Date,default:null},cancelReason:{type:String,default:null,maxlength:1000},
  clinicalCompletion:{type:clinicalCompletion,default:null},
  version:versionField(),
},catalogSchemaOptions('visits'));
schema.pre('validate',function(){
  if(this.clinicalCompletion && (!['CLINICALLY_COMPLETED','CLOSED'].includes(this.status) || this.clinicallyCompletedAt?.getTime()!==this.clinicalCompletion.signedAt.getTime()))this.invalidate('clinicalCompletion','Bằng chứng hoàn tất phải khớp trạng thái và thời điểm ký');
  if(this.mode==='IN_PERSON'&&!this.assignment?.roomId)this.invalidate('assignment.roomId','Khám trực tiếp phải có phòng');
  if(this.mode==='ONLINE'&&this.assignment?.roomId)this.invalidate('assignment.roomId','Khám trực tuyến không gán phòng vật lý');
  if(['CLINICALLY_COMPLETED','CLOSED'].includes(this.status)&&!this.clinicallyCompletedAt)this.invalidate('clinicallyCompletedAt','Thiếu mốc hoàn tất chuyên môn');
  if(this.status==='CLOSED'&&!this.closedAt)this.invalidate('closedAt','Thiếu mốc đóng lượt');
  if(this.status==='CANCELLED'&&(!this.cancelledAt||!this.cancelReason?.trim()))this.invalidate('cancelReason','Hủy lượt cần thời điểm và lý do');
  if(this.status==='CHECKED_IN'&&(this.clinicallyCompletedAt||this.closedAt||this.cancelledAt||this.cancelReason))this.invalidate('status','Lượt vừa tiếp nhận không mang dữ liệu kết thúc/hủy');
  try { new Intl.DateTimeFormat('en',{timeZone:this.timeZone}); } catch { this.invalidate('timeZone','Múi giờ không hợp lệ'); }
});
schema.index({facilityId:1,visitCode:1},{unique:true});
schema.index({facilityId:1,appointmentId:1},{unique:true,partialFilterExpression:{appointmentId:{$type:'objectId'}}});
schema.index({facilityId:1,patientId:1,createdAt:-1});
schema.index({facilityId:1,'assignment.doctorId':1,status:1,createdAt:1});
schema.index({facilityId:1,'assignment.roomId':1,status:1});
schema.index({facilityId:1,'reception.checkedInAt':-1,_id:-1});
schema.index({facilityId:1,serviceDate:1,status:1});
schema.index({facilityId:1,'assignment.departmentId':1,serviceDate:1,status:1});
export const VisitModel=model<VisitRecord>('AccessVisit',schema);
