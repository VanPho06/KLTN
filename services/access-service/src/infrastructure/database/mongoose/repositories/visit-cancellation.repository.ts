import {createHash,randomUUID} from 'node:crypto';
import {Types,type Connection,type ClientSession} from 'mongoose';
import {CatalogError} from '../../../../application/errors/catalog.error.js';
import type {CatalogActor} from '../../../../application/ports/catalog-authorization.port.js';
import {assertCancellationConfig,callCancellation} from '../../../../application/usecases/visit-cancellation-remote.js';
import {CANCELLATION_SERVICES,evidenceClear,visitMayCancel,queueMayCancel,terminal,stale,type CancellationCommand,type CancellationIdentity,type CancellationResult,type CancellationState} from '../../../../domain/reception/visit-cancellation.policy.js';
import type {VisitRecord} from '../models/visit.model.js';
import type {AppointmentRecord} from '../models/appointment.model.js';
import type {QueueEntryRecord} from '../models/queue-entry.model.js';
import {recordQueueEvent} from './queue-transaction.js';
type Operation=CancellationIdentity&{_id:string;requestId:string;actorAccountId:string;actorStaffId:string;reason:string;state:CancellationState;startedAt:Date;finishedAt:Date|null;releasedAt:Date|null;cancelledVersion?:number;cancelledAt?:Date};
type Control={_id:string;holder:string|null;sequence:number};
type StoredVisit=VisitRecord&{_id:Types.ObjectId};
type StoredAppointment=AppointmentRecord&{_id:Types.ObjectId};
const opts={readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000} as const;
const unavailable=(m:string)=>new CatalogError('CATALOG_STORAGE_NOT_READY',m);
const conflict=(m:string)=>new CatalogError('INVALID_VISIT_STATE',m);
const oid=(s:string)=>new Types.ObjectId(s);
const sameId=(a:unknown,b:unknown)=>a instanceof Types.ObjectId&&b instanceof Types.ObjectId&&a.equals(b);
const date=(v:unknown):v is Date=>v instanceof Date&&Number.isFinite(+v);
const labels:Record<string,string>={S3:'Lâm sàng/điều dưỡng',S4:'Cận lâm sàng',S5:'Nhà thuốc',S6:'Tài chính'};
export class VisitCancellationRepository{
 constructor(private readonly connection:Connection,private readonly clock=()=>new Date()){}
 private db(){const db=this.connection.db;if(!db||db.databaseName!=='shms_access')throw unavailable('Storage S2 chưa sẵn sàng');return db;}
 private operations(){return this.db().collection<Operation>('visit_cancellation_operations');}
 private controls(){return this.db().collection<Control>('visit_cancellation_control');}
 private identity(o:Operation):CancellationIdentity{return {operationId:o.operationId,facilityId:o.facilityId,visitId:o.visitId,expectedVersion:o.expectedVersion};}
 private async provision(){const db=this.db();for(const name of ['visit_cancellation_operations','visit_cancellation_control'])if(!await db.listCollections({name},{nameOnly:true}).hasNext()){try{await db.createCollection(name);}catch(e){if(!(e&&typeof e==='object'&&'code' in e&&e.code===48))throw e;}}try{await this.controls().updateOne({_id:'global'},{$setOnInsert:{holder:null,sequence:0}},{upsert:true,writeConcern:{w:'majority'}});}catch(e){if(!(e&&typeof e==='object'&&'code' in e&&e.code===11000))throw e;}}
 private async touch(s:ClientSession){const c=await this.controls().findOneAndUpdate({_id:'global'},{$inc:{sequence:1}},{session:s,returnDocument:'after'});if(!c)throw unavailable('Thiếu khóa điều phối hủy lượt');return c;}
 private same(o:Operation,b:CancellationIdentity,a:CatalogActor,c:CancellationCommand){return o.operationId===b.operationId&&o.facilityId===b.facilityId&&o.visitId===b.visitId&&o.expectedVersion===b.expectedVersion&&o.requestId===c.operationId&&o.reason===c.reason&&o.actorAccountId===a.accountId&&o.actorStaffId===a.staffId;}
 private async local(a:CatalogActor,id:string,version:number,s:ClientSession){
  const db=this.db(),facilityId=oid(a.facilityId),visitId=oid(id),query={facilityId,visitId},read={session:s,maxTimeMS:3000};
  const v=await db.collection<StoredVisit>('visits').findOne({_id:visitId,facilityId},read);if(!v)throw new CatalogError('VISIT_NOT_FOUND','Không tìm thấy lượt khám trong cơ sở');
  if(v.version!==version)throw new CatalogError('VERSION_CONFLICT','Lượt khám đã thay đổi, tải lại trước khi hủy');
  if(!visitMayCancel(v,version)||!date(v.reception?.checkedInAt)||!(v.appointmentId instanceof Types.ObjectId)||!(v.assignment?.roomId instanceof Types.ObjectId)||v.reception.source!=='APPOINTMENT')throw conflict('Chỉ hủy lượt khám trực tiếp đã tiếp nhận nhưng chưa bắt đầu chuyên môn');
  const ap=await db.collection<StoredAppointment>('appointments').findOne({_id:v.appointmentId,facilityId},read);
  if(!ap||ap.source==='AI_JOURNEY'||ap.status!=='CHECKED_IN'||!sameId(ap.patientId,v.patientId)||!sameId(ap.practitionerId,v.assignment.doctorId)||!sameId(ap.serviceId,v.serviceId)||!date(ap.checkedInAt)||+ap.checkedInAt!==+v.reception.checkedInAt)throw conflict('Lịch hẹn và lượt khám không nhất quán; cần đối soát');
  const queues=await db.collection<QueueEntryRecord>('queue_entries').find(query,read).sort({createdAt:1,_id:1}).limit(101).toArray();
  if(!queueMayCancel(v.status,queues)||queues.some(q=>!sameId(q.patientId,v.patientId)||!sameId(q.doctorId,v.assignment.doctorId)||!sameId(q.roomId,v.assignment.roomId)||q.serviceDate!==v.serviceDate||q.timeZone!==v.timeZone||!date(q.checkedInAt)||+q.checkedInAt<+v.reception.checkedInAt))throw conflict('Hàng đợi không còn ở trạng thái trước khám hoặc dữ liệu không nhất quán');
  if(queues.length&&await db.collection('queue_events').findOne({facilityId,queueEntryId:{$in:queues.map(q=>q._id)},eventType:{$in:['SERVICE_STARTED','COMPLETED','COMPLETED_BY_CLINICAL_SIGNATURE','PAUSED_FOR_RESULTS','RESUMED_AFTER_RESULTS','CANCELLED']}},read))throw conflict('Đã có lịch sử phục vụ hoặc hủy hàng đợi');
  // V1 does not undo journey plans. Block even a REQUESTED journey; no orphan supplemental appointments.
  for(const [name,where] of [['patient_journey_requests',query],['journey_clinical_evidence',query],['journey_executions',{facilityId,primaryVisitId:visitId}],['journey_ai_proposals',{facilityId,primaryVisitId:visitId}],['inbox_events',{facilityId,'envelope.payload.visitId':id}]] as const){if(await db.collection(name).findOne(where,read))throw conflict('Lượt khám đã phát sinh hành trình AI hoặc sự kiện chuyên môn; không hỗ trợ hủy V1');}
  return {v,queues};
 }
 private async begin(a:CatalogActor,b:CancellationIdentity,c:CancellationCommand){return this.connection.transaction(async s=>{
  const control=await this.touch(s),old=await this.operations().findOne({_id:b.operationId},{session:s});
  if(old){if(!this.same(old,b,a,c))throw new CatalogError('IDEMPOTENCY_CONFLICT','Mã yêu cầu đã dùng với nội dung khác');if(old.state==='PREPARING'&&control.holder!==old.operationId)throw unavailable('Khóa điều phối không khớp');return old;}
  if(control.holder!==null)throw conflict('Đang có yêu cầu hủy khác hoặc đang phục hồi khóa; thử lại sau');
  await this.local(a,b.visitId,b.expectedVersion,s);
  const o:Operation={...b,_id:b.operationId,requestId:c.operationId,reason:c.reason,actorAccountId:a.accountId,actorStaffId:a.staffId,state:'PREPARING',startedAt:this.clock(),finishedAt:null,releasedAt:null};
  await this.operations().insertOne(o,{session:s});await this.controls().updateOne({_id:'global'},{$set:{holder:o.operationId}},{session:s});return o;
 },opts);}
 private async abort(operationId:string,onlyStale=false){return this.connection.transaction(async s=>{
  const ctrl=await this.touch(s),o=await this.operations().findOne({_id:operationId},{session:s});if(!o)throw unavailable('Không tìm thấy yêu cầu hủy');if(terminal(o.state))return o;
  if(ctrl.holder!==o.operationId)throw unavailable('Khóa điều phối không khớp');if(onlyStale&&!stale(o.state,+o.startedAt,+this.clock()))return o;
  const row=await this.operations().findOneAndUpdate({_id:o.operationId,state:'PREPARING'},{$set:{state:'ABORTED',finishedAt:this.clock()}},{session:s,returnDocument:'after'});if(!row)throw unavailable('Chưa xác định kết quả hủy');return row;
 },opts);}
 private async commit(a:CatalogActor,o:Operation,correlationId:string,evidence:readonly {service:string;blockers:readonly string[]}[]){return this.connection.transaction(async s=>{
  const ctrl=await this.touch(s),current=await this.operations().findOne({_id:o.operationId},{session:s});if(!current)throw unavailable('Thiếu chứng từ yêu cầu hủy');if(current.state==='COMMITTED')return current;
  if(current.state!=='PREPARING'||ctrl.holder!==o.operationId||!evidenceClear(evidence))throw conflict('Yêu cầu hủy không còn hợp lệ');
  const db=this.db(),facilityId=oid(a.facilityId),visitId=oid(o.visitId),now=this.clock();
  const g=await db.collection('catalog_write_guards').updateOne({_id:facilityId},{$set:{changeToken:randomUUID(),updatedAt:now}},{session:s});if(g.matchedCount!==1)throw unavailable('Thiếu khóa ghi S2');
  const {v,queues}=await this.local(a,o.visitId,o.expectedVersion,s);
  for(const q of queues.filter(q=>q.active)){
   const changed=await db.collection<QueueEntryRecord>('queue_entries').updateOne({_id:q._id,facilityId,status:q.status,active:true,version:q.version},{$set:{status:'CANCELLED',active:false,serving:false,updatedAt:now},$inc:{version:1}},{session:s});if(changed.modifiedCount!==1)throw new CatalogError('VERSION_CONFLICT','Hàng đợi đã thay đổi');
   await recordQueueEvent(db,s,a,{...q,status:'CANCELLED',active:false,serving:false,updatedAt:now,version:q.version+1},'CANCELLED',now,correlationId,o.reason,{operationId:o.operationId,beforeVersion:q.version,afterVersion:q.version+1,visitStatusAfter:'CANCELLED',visitVersionAfter:v.version+1});
  }
  const updated=await db.collection<StoredVisit>('visits').updateOne({_id:visitId,facilityId,status:v.status,version:v.version},{$set:{status:'CANCELLED',cancelledAt:now,cancelReason:o.reason,updatedAt:now},$inc:{version:1}},{session:s});if(updated.modifiedCount!==1)throw new CatalogError('VERSION_CONFLICT','Lượt khám đã thay đổi');
  await db.collection('audit_events').insertOne({_id:new Types.ObjectId(),facilityId,actorId:oid(a.accountId),actorRoleSnapshot:'STAFF',action:'VISIT_CANCELLED',targetType:'VISITS',targetId:o.visitId,outcome:'SUCCESS',reason:o.reason,correlationId,occurredAt:now,createdAt:now,metadata:{staffId:a.staffId,operationId:o.operationId,beforeVersion:v.version,afterVersion:v.version+1,appointmentId:v.appointmentId?.toHexString(),appointmentRetained:true,slotRetained:true,services:CANCELLATION_SERVICES,queueEntryIds:queues.filter(q=>q.active).map(q=>q._id.toHexString())}},{session:s});
  const done=await this.operations().findOneAndUpdate({_id:o.operationId,state:'PREPARING'},{$set:{state:'COMMITTED',finishedAt:now,cancelledAt:now,cancelledVersion:v.version+1}},{session:s,returnDocument:'after'});if(!done)throw unavailable('Chưa xác định kết quả hủy');return done;
 },opts);}
 private async cleanup(o:Operation){
  if(!terminal(o.state))return false;if(o.releasedAt)return true;
  // For a committed visit install permanent visit fence in each service before releasing its gate.
  const results=await Promise.allSettled(CANCELLATION_SERVICES.map(s=>callCancellation(s,this.identity(o),o.state==='COMMITTED'?'seal':'release')));if(results.some(x=>x.status==='rejected'))return false;
  await this.connection.transaction(async s=>{const ctrl=await this.touch(s),row=await this.operations().findOne({_id:o.operationId},{session:s});if(!row||!terminal(row.state))throw unavailable('Không thể giải phóng khóa yêu cầu chưa hoàn tất');if(ctrl.holder===o.operationId)await this.controls().updateOne({_id:'global',holder:o.operationId},{$set:{holder:null}},{session:s});if(!row.releasedAt)await this.operations().updateOne({_id:o.operationId},{$set:{releasedAt:this.clock()}},{session:s});},opts);return true;
 }
 private result(o:Operation,replayed:boolean,cleanupPending:boolean):CancellationResult{if(o.state!=='COMMITTED'||!date(o.cancelledAt)||typeof o.cancelledVersion!=='number')throw unavailable('Chưa xác định kết quả hủy');return {visitId:o.visitId,status:'CANCELLED',version:o.cancelledVersion,cancelledAt:o.cancelledAt.toISOString(),reason:o.reason,replayed,cleanupPending};}
 async cancel(a:CatalogActor,visitId:string,c:CancellationCommand,correlationId:string){
  if(process.env.VISIT_CANCELLATION_ENABLED!=='1')throw unavailable('Chức năng hủy lượt chưa bật sau khi nghiệm thu cấu hình');
  try{assertCancellationConfig();}catch{throw unavailable('Thiếu cấu hình kiểm tra S3/S4/S5/S6');}
  await this.provision();const b:CancellationIdentity={operationId:createHash('sha256').update(JSON.stringify(['visit-cancel-v1',a.facilityId,a.accountId,c.operationId])).digest('hex').slice(0,32),facilityId:a.facilityId,visitId,expectedVersion:c.expectedVersion};
  const old=await this.operations().findOne({_id:b.operationId});if(!old){const probes=await Promise.allSettled(CANCELLATION_SERVICES.map(s=>callCancellation(s,b,'probe')));if(probes.some(p=>p.status==='rejected'))throw unavailable('S3/S4/S5/S6 chưa cùng phiên bản hoặc chưa sẵn sàng');}
  const o=await this.begin(a,b,c);
  if(o.state==='COMMITTED')return this.result(o,true,!await this.cleanup(o).catch(()=>false));
  if(o.state==='ABORTED'){if(!await this.cleanup(o).catch(()=>false))throw unavailable('Yêu cầu cũ đã dừng nhưng còn khóa chờ phục hồi; thử lại cùng yêu cầu');throw conflict('Yêu cầu cũ đã dừng; tải lại và tạo yêu cầu mới');}
  let done:Operation;try{
   const locks=await Promise.allSettled(CANCELLATION_SERVICES.map(s=>callCancellation(s,b,'acquire')));if(locks.some(x=>x.status==='rejected'))throw unavailable('Chưa lấy đủ khóa liên phân hệ');
   const evidence=await Promise.allSettled(CANCELLATION_SERVICES.map(s=>callCancellation(s,b,'inspect')));if(evidence.some(x=>x.status==='rejected'))throw unavailable('Chưa kiểm tra đủ dữ liệu liên phân hệ');
   const checked=evidence.map(x=>{if(x.status!=='fulfilled')throw unavailable('Thiếu bằng chứng');return x.value;});
   if(!evidenceClear(checked))throw conflict('Không thể hủy: đã phát sinh dữ liệu '+checked.filter(x=>x.blockers.length).map(x=>labels[x.service]+': '+x.blockers.join(', ')).join('; ')+'. V1 không tự hủy hoặc hoàn tiền.');
   done=await this.commit(a,o,correlationId,checked);
  }catch(e){const stopped=await this.abort(o.operationId).catch(()=>null);if(!stopped)throw unavailable('Chưa xác định kết quả; thử lại cùng yêu cầu, không sửa database');const cleaned=await this.cleanup(stopped).catch(()=>false);if(stopped.state==='COMMITTED')return this.result(stopped,true,!cleaned);if(!cleaned)throw unavailable('Chưa giải phóng đủ khóa; thử lại cùng yêu cầu khi dịch vụ sẵn sàng');throw e;}
  return this.result(done,false,!await this.cleanup(done).catch(()=>false));
 }
 async recover(){const ctrl=await this.controls().findOne({_id:'global'});if(!ctrl?.holder)return;const o=await this.operations().findOne({_id:ctrl.holder});if(!o)throw unavailable('Thiếu chứng từ phục hồi hủy lượt');const row=o.state==='PREPARING'?await this.abort(o.operationId,true):o;if(terminal(row.state))await this.cleanup(row);}
}
