import {Types,type Connection} from 'mongoose';
import {MAX_ROWS,MAX_QUEUE_ROWS,readsAppointments,readsSlots,readsDetails,summarize,tooLarge,inconsistent,vnDay,type ReportQuery,type ReportActor,type VisitRow,type AppointmentRow,type SlotRow,type StartRow} from '../../../../domain/supervision/operations-report.policy.js';
import type {OperationsRepository} from '../../../../application/ports/operations-report.port.js';
import {CatalogError} from '../../../../application/errors/catalog.error.js';
const O=(s:string)=>new Types.ObjectId(s);
const hex=(v:unknown)=>{if(!(v instanceof Types.ObjectId))throw inconsistent();return v.toHexString();};
const time=(v:unknown)=>{if(!(v instanceof Date)||!Number.isFinite(+v))throw inconsistent();return +v;};
export class MongoOperationsReportRepository implements OperationsRepository{
 constructor(private readonly connection:Connection){}
 async read(a:ReportActor,q:ReportQuery,now:number){const db=this.connection.db;if(!db||db.databaseName!=='shms_access')throw new CatalogError('CATALOG_STORAGE_NOT_READY','S2 chưa sẵn sàng');const facilityId=O(a.facilityId),doctorId=q.scope==='SELF'?a.staffId:q.doctorId,range={$gte:q.from,$lt:q.to};
 return this.connection.transaction(async session=>{
  const opts={session,maxTimeMS:5000};
  const f=await db.collection('facilities').findOne({_id:facilityId,status:'ACTIVE'},{...opts,projection:{timezone:1}});if(!f)throw new CatalogError('FACILITY_NOT_AVAILABLE','Cơ sở không hoạt động');if(f.timezone!=='Asia/Ho_Chi_Minh')throw new CatalogError('INVALID_QUERY','Báo cáo V1 hỗ trợ múi giờ Việt Nam');
  if(q.departmentId&&!await db.collection('departments').findOne({_id:O(q.departmentId),facilityId,...(q.scope==='DEPARTMENT'?{status:'ACTIVE'}:{})},{...opts,projection:{_id:1}}))throw new CatalogError('CATALOG_NOT_FOUND','Không tìm thấy khoa thuộc cơ sở');
  if(q.specialtyId&&!await db.collection('specialties').findOne({_id:O(q.specialtyId),facilityId},{...opts,projection:{_id:1}}))throw new CatalogError('CATALOG_NOT_FOUND','Không tìm thấy chuyên khoa thuộc cơ sở');
  const common={facilityId,...(doctorId?{practitionerId:O(doctorId)}:{}),...(q.specialtyId?{specialtyId:O(q.specialtyId)}:{})};
  const rows=await db.collection('visits').find({facilityId,serviceDate:{$gte:q.start,$lte:q.end},...(doctorId?{'assignment.doctorId':O(doctorId)}:{}),...(q.departmentId?{'assignment.departmentId':O(q.departmentId)}:{}),...(q.specialtyId?{'assignment.specialtyId':O(q.specialtyId)}:{}),...(q.scope==='NURSING'?{status:{$in:['CHECKED_IN','WAITING','IN_EXAMINATION','WAITING_RESULTS']}}:{})},{...opts,projection:{_id:1,patientId:1,assignment:1,status:1,serviceDate:1,'reception.checkedInAt':1,clinicallyCompletedAt:1}}).limit(MAX_ROWS+1).toArray();if(rows.length>MAX_ROWS)throw tooLarge();
  const visits:VisitRow[]=rows.map(v=>({id:hex(v._id),patientId:hex(v.patientId),doctorId:hex(v.assignment?.doctorId),specialtyId:hex(v.assignment?.specialtyId),departmentId:hex(v.assignment?.departmentId),status:String(v.status),day:String(v.serviceDate),checkedInAt:time(v.reception?.checkedInAt),clinicallyCompletedAt:v.clinicallyCompletedAt==null?null:time(v.clinicallyCompletedAt)}));
  let appointments:AppointmentRow[]|null=null,slots:SlotRow[]|null=null;const starts:StartRow[]=[];
  if(readsAppointments(q)){const ap=await db.collection('appointments').find({...common,startAt:range},{...opts,projection:{status:1,startAt:1,practitionerId:1,specialtyId:1}}).limit(MAX_ROWS+1).toArray();if(ap.length>MAX_ROWS)throw tooLarge();appointments=ap.map(x=>({status:String(x.status),day:vnDay(time(x.startAt)),doctorId:hex(x.practitionerId),specialtyId:hex(x.specialtyId)}));}
  if(readsSlots(q)){const ss=await db.collection('appointment_slots').find({...common,startAt:range},{...opts,projection:{status:1,capacity:1,reservedCount:1}}).limit(MAX_ROWS+1).toArray();if(ss.length>MAX_ROWS)throw tooLarge();slots=ss.map(x=>({status:String(x.status),capacity:x.capacity,reservedCount:x.reservedCount}));}
  if(readsDetails(q)&&rows.length){for(let i=0;i<rows.length;i+=500){const qe=await db.collection('queue_entries').find({facilityId,visitId:{$in:rows.slice(i,i+500).map(x=>x._id)},inServiceAt:{$type:'date'}},{...opts,projection:{visitId:1,patientId:1,doctorId:1,serviceDate:1,inServiceAt:1,completedAt:1,status:1}}).limit(MAX_QUEUE_ROWS-starts.length+1).toArray();for(const x of qe)starts.push({visitId:hex(x.visitId),patientId:hex(x.patientId),doctorId:hex(x.doctorId),day:String(x.serviceDate),inServiceAt:time(x.inServiceAt),completedAt:x.completedAt==null?null:time(x.completedAt),status:String(x.status)});if(starts.length>MAX_QUEUE_ROWS)throw tooLarge();}}
  const report=summarize(q,a,appointments,visits,slots,starts,Math.max(now,Date.now()));
  for(const [collection,groups] of [['specialties',report.bySpecialty],['departments',report.byDepartment]] as const){if(!groups.length)continue;const labels=await db.collection(collection).find({facilityId,_id:{$in:groups.map(x=>O(x.id))}},{...opts,projection:{name:1}}).toArray();const names=new Map(labels.map(x=>[hex(x._id),String(x.name)]));for(const g of groups){const label=names.get(g.id);if(label)g.name=label;}}
  return report;
 },{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000});}
}
