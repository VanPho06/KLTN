import {Types,type Connection,type ClientSession} from 'mongoose';
import {randomUUID} from 'node:crypto';
import {CatalogError} from '../../../../application/errors/catalog.error.js';
import type {CatalogActor} from '../../../../application/ports/catalog-authorization.port.js';
import {assertClosureConfig,callClosureGate,assessVisitCompletion,type ClosureIdentity} from '../../../../application/usecases/visit-completion-evidence.use-case.js';
import {allServicesPassed,mayCommit,mayRelease,shouldAbortStale,CLOSURE_SERVICES,type ClosureState} from '../../../../domain/reception/visit-closure.policy.js';
import {readLocalVisitCompletion} from './visit-completion-readiness.read.js';
import type {VisitRecord} from '../models/visit.model.js';
type StoredVisit=VisitRecord&{_id:Types.ObjectId};
type Operation=ClosureIdentity&{_id:string;actorAccountId:string;actorStaffId:string;state:ClosureState;startedAt:Date;finishedAt:Date|null;releasedAt:Date|null;closedVersion?:number;closedAt?:Date};
type Control={_id:string;holder:string|null;sequence:number};
const tx={readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000} as const;
const unavailable=(message:string)=>new CatalogError('CATALOG_STORAGE_NOT_READY',message);
const conflict=(message:string)=>new CatalogError('INVALID_VISIT_STATE',message);
export type VisitClosureResult={visitId:string;status:'CLOSED';version:number;closedAt:string;operationId:string|null;replayed:boolean;cleanupPending:boolean};
export class VisitClosureRepository{
 constructor(private readonly connection:Connection,private readonly clock=()=>new Date()){}
 private db(){const db=this.connection.db;if(!db||db.databaseName!=='shms_access')throw unavailable('Storage S2 chưa sẵn sàng');return db;}
 private operations(){return this.db().collection<Operation>('visit_closure_operations');}
 private controls(){return this.db().collection<Control>('visit_closure_control');}
 private visits(){return this.db().collection<StoredVisit>('visits');}
 private identity(o:Operation):ClosureIdentity{return {operationId:o.operationId,facilityId:o.facilityId,visitId:o.visitId,expectedVersion:o.expectedVersion};}
 private same(o:Operation,b:ClosureIdentity,a:CatalogActor){return o.operationId===b.operationId&&o.facilityId===b.facilityId&&o.visitId===b.visitId&&o.expectedVersion===b.expectedVersion&&o.actorAccountId===a.accountId&&o.actorStaffId===a.staffId;}
 private async touch(s:ClientSession){const c=await this.controls().findOneAndUpdate({_id:'global'},{$inc:{sequence:1},$setOnInsert:{holder:null}},{session:s,upsert:true,returnDocument:'after'});if(!c)throw unavailable('Không lấy được khóa điều phối đóng lượt');return c;}
 private async loadVisit(a:CatalogActor,visitId:string,s?:ClientSession){const v=await this.visits().findOne({_id:new Types.ObjectId(visitId),facilityId:new Types.ObjectId(a.facilityId)},s?{session:s,maxTimeMS:3000}:{maxTimeMS:3000});if(!v)throw new CatalogError('VISIT_NOT_FOUND','Không tìm thấy lượt khám trong cơ sở');return v;}
 private result(o:Operation,replayed:boolean,cleanupPending:boolean):VisitClosureResult{if(o.state!=='COMMITTED'||!o.closedAt||!Number.isSafeInteger(o.closedVersion))throw unavailable('Chưa xác minh được kết quả đóng lượt');return {visitId:o.visitId,status:'CLOSED',version:o.closedVersion!,closedAt:o.closedAt.toISOString(),operationId:o.operationId,replayed,cleanupPending};}
 private async begin(a:CatalogActor,b:ClosureIdentity){return this.connection.transaction(async s=>{
  const ctrl=await this.touch(s),existing=await this.operations().findOne({_id:b.operationId},{session:s});
  if(existing){if(!this.same(existing,b,a))throw new CatalogError('IDEMPOTENCY_CONFLICT','Mã thao tác đã dùng cho yêu cầu khác');if(existing.state==='PREPARING'&&ctrl.holder!==existing.operationId)throw unavailable('Khóa điều phối không khớp');return existing;}
  const v=await this.loadVisit(a,b.visitId,s);
  if(v.status==='CLOSED'){
   const old=await this.operations().findOne({facilityId:a.facilityId,visitId:b.visitId,state:'COMMITTED'},{session:s});
   if(!old||!v.closedAt||old.closedVersion!==v.version||old.closedAt?.getTime()!==v.closedAt.getTime())throw conflict('Lượt đã đóng; tải lại và kiểm tra chứng từ đóng lượt');return old;
  }
  if(ctrl.holder!==null)throw conflict('Đang có thao tác đóng lượt khác hoặc đang phục hồi khóa; thử lại sau khi hệ thống xác nhận');
  const now=this.clock(),local=await readLocalVisitCompletion(this.db(),s,a,b.visitId,now,true);
  if(!mayCommit('PREPARING',local.version,b.expectedVersion,local.visitStatus,local.localReady))throw conflict('Lượt khám chưa đủ điều kiện cục bộ hoặc phiên bản đã thay đổi');
  const o:Operation={...b,_id:b.operationId,actorAccountId:a.accountId,actorStaffId:a.staffId,state:'PREPARING',startedAt:now,finishedAt:null,releasedAt:null};
  await this.operations().insertOne(o,{session:s});await this.controls().updateOne({_id:'global'},{$set:{holder:o.operationId}},{session:s});return o;
 },tx);}
 private async abort(operationId:string,onlyIfStale=false){return this.connection.transaction(async s=>{
  const c=await this.touch(s),o=await this.operations().findOne({_id:operationId},{session:s});if(!o)throw unavailable('Không tìm thấy yêu cầu đóng lượt');
  if(o.state!=='PREPARING')return o;
  if(c.holder!==operationId)throw unavailable('Khóa điều phối không khớp');
  if(onlyIfStale&&!shouldAbortStale(o.state,+o.startedAt,+this.clock()))return o;
  const n=await this.operations().findOneAndUpdate({_id:operationId,state:'PREPARING'},{$set:{state:'ABORTED',finishedAt:this.clock()}},{session:s,returnDocument:'after'});if(!n)throw unavailable('Chưa xác định kết quả yêu cầu');return n;
 },tx);}
 private async commit(a:CatalogActor,o:Operation,correlationId:string,evidence:Awaited<ReturnType<typeof assessVisitCompletion>>){
  return this.connection.transaction(async s=>{
   const ctrl=await this.touch(s),current=await this.operations().findOne({_id:o.operationId},{session:s});if(!current)throw unavailable('Không tìm thấy yêu cầu');
   if(current.state==='COMMITTED')return current;
   if(ctrl.holder!==o.operationId||current.state!=='PREPARING'||!this.same(current,this.identity(o),a))throw conflict('Yêu cầu đóng lượt đã bị hủy hoặc thay đổi');
   // Same facility guard used by queue/clinical-signature mutations. Serialize local queue changes and closure.
   const now=this.clock(),facilityId=new Types.ObjectId(a.facilityId),visitId=new Types.ObjectId(o.visitId);
   const g=await this.db().collection('catalog_write_guards').updateOne({_id:facilityId},{$set:{changeToken:randomUUID(),updatedAt:now}},{session:s});if(g.matchedCount!==1)throw unavailable('Thiếu khóa ghi S2; chạy kiểm tra storage');
   const local=await readLocalVisitCompletion(this.db(),s,a,o.visitId,now,true);
   if(!mayCommit(current.state,local.version,o.expectedVersion,local.visitStatus,local.localReady)||evidence.version!==o.expectedVersion||evidence.visitId!==o.visitId||evidence.patientId!==local.patientId||evidence.assessment!=='NO_BLOCKERS_IN_SNAPSHOTS'||!allServicesPassed(evidence.checks))throw conflict('Bằng chứng kết thúc lượt không còn hợp lệ');
   const v=await this.visits().updateOne({_id:visitId,facilityId,status:'CLINICALLY_COMPLETED',version:o.expectedVersion,closedAt:null},{$set:{status:'CLOSED',closedAt:now,updatedAt:now},$inc:{version:1}},{session:s});
   if(v.modifiedCount!==1)throw new CatalogError('VERSION_CONFLICT','Lượt khám đã thay đổi');
   await this.db().collection('audit_events').insertOne({_id:new Types.ObjectId(),facilityId,actorId:new Types.ObjectId(a.accountId),actorRoleSnapshot:'STAFF',action:'VISIT_CLOSED',targetType:'VISITS',targetId:o.visitId,outcome:'SUCCESS',reason:null,correlationId,occurredAt:now,createdAt:now,metadata:{staffId:a.staffId,operationId:o.operationId,beforeVersion:o.expectedVersion,afterVersion:o.expectedVersion+1,scope:'VISIT',checkedAt:evidence.checkedAt,services:['S2','S3','S4','S6']}},{session:s});
   const done=await this.operations().findOneAndUpdate({_id:o.operationId,state:'PREPARING'},{$set:{state:'COMMITTED',finishedAt:now,closedAt:now,closedVersion:o.expectedVersion+1}},{session:s,returnDocument:'after'});if(!done)throw unavailable('Chưa xác nhận kết quả đóng lượt');return done;
  },tx);
 }
 private async cleanup(o:Operation){
  if(!mayRelease(o.state))return false;if(o.releasedAt)return true;
  const settled=await Promise.allSettled(CLOSURE_SERVICES.map(s=>callClosureGate(s,this.identity(o),'release')));
  if(settled.some(x=>x.status==='rejected'))return false;
  await this.connection.transaction(async s=>{
   const c=await this.touch(s),current=await this.operations().findOne({_id:o.operationId},{session:s});if(!current||!mayRelease(current.state))throw unavailable('Không được giải phóng khóa khi thao tác chưa kết thúc');
   if(c.holder===o.operationId)await this.controls().updateOne({_id:'global',holder:o.operationId},{$set:{holder:null}},{session:s});
   if(!current.releasedAt)await this.operations().updateOne({_id:o.operationId},{$set:{releasedAt:this.clock()}},{session:s});
  },tx);return true;
 }
 async close(a:CatalogActor,visitId:string,command:{operationId:string;expectedVersion:number},correlationId:string):Promise<VisitClosureResult>{
  if(process.env.VISIT_CLOSURE_ENABLED!=='1')throw unavailable('Chức năng đóng lượt chưa được bật sau nghiệm thu cấu hình');
  try{assertClosureConfig();}catch{throw unavailable('Thiếu cấu hình kết nối S3/S4/S6');}
  const identity={...command,facilityId:a.facilityId,visitId};
  // Check all patched endpoints before acquiring a new durable lock. Existing requests can still replay and recover.
  const existing=await this.operations().findOne({_id:command.operationId});
  if(!existing){const probes=await Promise.allSettled(CLOSURE_SERVICES.map(s=>callClosureGate(s,identity,'probe')));if(probes.some(x=>x.status==='rejected'))throw unavailable('S3/S4/S6 chưa cùng phiên bản Visit Closure hoặc chưa kết nối được');}
  const o=await this.begin(a,identity);
  if(o.state==='COMMITTED'){const cleaned=await this.cleanup(o).catch(()=>false);return this.result(o,true,!cleaned);}
  if(o.state==='ABORTED'){await this.cleanup(o).catch(()=>false);throw conflict('Yêu cầu cũ đã hủy; tải lại và tạo thao tác mới');}
  let done:Operation;
  try{
   const locked=await Promise.allSettled(CLOSURE_SERVICES.map(s=>callClosureGate(s,this.identity(o),'acquire')));if(locked.some(x=>x.status==='rejected'))throw unavailable('Chưa lấy đủ khóa S3/S4/S6');
   const read=()=>this.connection.transaction(s=>readLocalVisitCompletion(this.db(),s,a,visitId,this.clock(),true),tx);
   const evidence=await assessVisitCompletion(read,a.facilityId,visitId,a.accountId);
   if(evidence.assessment!=='NO_BLOCKERS_IN_SNAPSHOTS'||evidence.version!==o.expectedVersion||!allServicesPassed(evidence.checks))throw conflict('Còn vướng mắc hoặc chưa đủ bằng chứng khám/CLS/tài chính; kiểm tra lại liên phân hệ');
   done=await this.commit(a,o,correlationId,evidence);
  }catch(error){
   // Unknown commit outcome: abort uses the same local transaction guard; it cannot change a COMMITTED receipt.
   // Never release remote locks until an authoritative terminal S2 state is read/recorded.
   const terminal=await this.abort(o.operationId).catch(()=>null);
   if(!terminal)throw unavailable('Chưa xác định kết quả đóng lượt; thử lại cùng yêu cầu, không thao tác thủ công database');
   const cleaned=await this.cleanup(terminal).catch(()=>false);
   if(terminal.state==='COMMITTED')return this.result(terminal,true,!cleaned);
   if(!cleaned)throw unavailable('Đã hủy đóng lượt nhưng còn khóa chờ phục hồi; tải lại sau khi các service sẵn sàng');
   throw error;
  }
  const cleaned=await this.cleanup(done).catch(()=>false);return this.result(done,false,!cleaned);
 }
 async recover(){
  const control=await this.controls().findOne({_id:'global'});if(!control?.holder)return;
  const o=await this.operations().findOne({_id:control.holder});if(!o)throw unavailable('Thiếu chứng từ điều phối; cần đối soát');
  const terminal=o.state==='PREPARING'?await this.abort(o.operationId,true):o;
  if(mayRelease(terminal.state))await this.cleanup(terminal);
 }
}
