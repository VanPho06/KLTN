import { Types,type Connection,type ClientSession } from 'mongoose';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import { object } from '../../../application/validation/clinical-input.js';
import type { ClinicalRoomWorkflow } from '../../../application/ports/clinical-room-workflow.port.js';
import type { ClinicalContextPort,ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type { AccessContextConfig } from '../../http/http-clinical-context.js';
import { roomVersion,uuid4,roomActionAllowed,validRoomWorkflow,type RoomAction,type RoomWorkflowState } from '../../../domain/clinical-room-workflow.js';
import { ClinicalRecordModel,type ClinicalRecordDocument } from './models/clinical-record.model.js';
import { loadDiagnosticDraft } from './diagnostic-draft-data.js';
import { pendingDiagnosticOrderCount } from './diagnostic-order-data.js';
import { lockDiagnosticResults } from './diagnostic-result-guard.js';
const tx={readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000} as const;
export class MongoClinicalRoomWorkflow implements ClinicalRoomWorkflow {
  constructor(private readonly connection:Connection,private readonly contexts:ClinicalContextPort,private readonly access:AccessContextConfig){}
  private db(){const db=this.connection.db;if(!db||db.databaseName!=='shms_clinical')throw new ClinicalError('CLINICAL_UNAVAILABLE','Storage S3 chưa sẵn sàng');return db;}
  private filter(c:ClinicalContext){return {facilityId:new Types.ObjectId(c.actor.facilityId),visitId:new Types.ObjectId(c.visit.id),patientId:new Types.ObjectId(c.visit.patientId)};}
  private async record(c:ClinicalContext,session:ClientSession){
    const r=await this.db().collection<ClinicalRecordDocument>('clinical_records').findOne(this.filter(c),{session,maxTimeMS:2000});
    if(r){await new ClinicalRecordModel(r).validate();if(r.roomWorkflow!==undefined&&!validRoomWorkflow(r.roomWorkflow))throw new ClinicalError('RECORD_DATA_INCONSISTENT','Dữ liệu tạm dừng không nhất quán');}return r;
  }
  private async evidence(c:ClinicalContext,r:ClinicalRecordDocument,session:ClientSession){
    const db=this.db(),recordId=r._id.toHexString();
    const draft=await loadDiagnosticDraft(db,c,recordId,session);
    const pendingResults=await pendingDiagnosticOrderCount(db,c,recordId,session,true);
    const orderCount=await db.collection('diagnostic_orders').countDocuments({...this.filter(c),clinicalRecordId:r._id},{session,maxTimeMS:2000});
    return {pendingResults,orderCount,hasPendingDraft:!!draft?.items.length};
  }
  async status(token:string,visitId:string){
    const c=await this.contexts.resolve(token,visitId,'ROOM_WORKFLOW');
    return this.connection.transaction(async session=>{
      const r=await this.record(c,session),state=r?.roomWorkflow??null;
      const base={visitStatus:c.visit.status,visitVersion:c.visit.version,recordVersion:r?.version??null,state,pendingResults:0,orderCount:0,canPause:false,canResume:false};
      if(!r||state?.state==='PENDING'||state&&c.visit.version<state.minVisitVersion||!['DRAFT','IN_PROGRESS'].includes(r.status)||!['IN_EXAMINATION','WAITING_RESULTS'].includes(c.visit.status))return base;
      const d=await this.evidence(c,r,session);
      return {...base,...d,canPause:roomActionAllowed('PAUSE',c.visit.status,r.status,d.pendingResults,d.orderCount,d.hasPendingDraft),canResume:roomActionAllowed('RESUME',c.visit.status,r.status,d.pendingResults,d.orderCount,d.hasPendingDraft)};
    },tx);
  }
  async execute(token:string,visitId:string,action:RoomAction,body:unknown,key:unknown,correlationId:string){
    const b=object(body,['expectedVersion','expectedVisitVersion']);
    if(!uuid4(key)||!roomVersion(b.expectedVersion)||!roomVersion(b.expectedVisitVersion)||b.expectedVersion>=2147483647||b.expectedVisitVersion>=2147483647)throw new ClinicalError('INVALID_INPUT','Cần UUIDv4 và version hợp lệ');
    const expectedVersion=b.expectedVersion,expectedVisitVersion=b.expectedVisitVersion,k=key.toLowerCase();
    const c=await this.contexts.resolve(token,visitId,'ROOM_WORKFLOW');
    await this.authorizeQueue(token,c,action);
    const op=await this.connection.transaction(async session=>{
      const db=this.db();await lockDiagnosticResults(db,session,c.actor.facilityId,c.visit.id);
      const r=await this.record(c,session);
      if(!r)throw new ClinicalError('RECORD_NOT_FOUND','Chưa mở phiếu khám');
      const old=r.roomWorkflow;
      if(old?.key===k){
        if(old.actorAccountId!==c.actor.accountId||old.action!==action||old.expectedVersion!==expectedVersion||old.expectedVisitVersion!==expectedVisitVersion)throw new ClinicalError('IDEMPOTENCY_CONFLICT','Key đã dùng với yêu cầu khác');
        return old;
      }
      if(old?.state==='PENDING')throw new ClinicalError('VERSION_CONFLICT','Có yêu cầu tạm dừng/khám tiếp chưa xác định kết quả. Tải lại và thử lại yêu cầu đó.');
      if(r.version!==expectedVersion||c.visit.version!==expectedVisitVersion||old&&c.visit.version<old.minVisitVersion)throw new ClinicalError('VERSION_CONFLICT','Phiếu hoặc lượt khám đã thay đổi');
      if(!['DRAFT','IN_PROGRESS'].includes(r.status)||r.latestSignedVersionId||r.signedAt||r.signedBy)throw new ClinicalError('INVALID_RECORD_STATE','Phiếu đã ký');
      const d=await this.evidence(c,r,session);
      if(!roomActionAllowed(action,c.visit.status,r.status,d.pendingResults,d.orderCount,d.hasPendingDraft))throw new ClinicalError('INVALID_VISIT_STATE',action==='PAUSE'?'Cần chỉ định CLS đã phát hành còn chờ kết quả và không có chỉ định nháp.':'Chưa có đủ kết quả CLS công bố hoặc trạng thái không phù hợp.');
      const state:RoomWorkflowState={key:k,actorAccountId:c.actor.accountId,action,state:'PENDING',expectedVersion,expectedVisitVersion,minVisitVersion:old?.minVisitVersion??0,queueEntryId:null,visitStatusAfter:null};
      const now=new Date();if(now<r.updatedAt)throw new ClinicalError('CLINICAL_UNAVAILABLE','Đồng hồ S3 không nhất quán');
      const change=await db.collection<ClinicalRecordDocument>('clinical_records').updateOne({_id:r._id,...this.filter(c),version:r.version,status:r.status,latestSignedVersionId:null,signedAt:null,signedBy:null},{$set:{roomWorkflow:state,updatedAt:now},$inc:{version:1}},{session});
      if(change.modifiedCount!==1)throw new ClinicalError('VERSION_CONFLICT','Phiếu vừa thay đổi');
      await db.collection('audit_events').insertOne({_id:new Types.ObjectId(),facilityId:r.facilityId,actorId:new Types.ObjectId(c.actor.accountId),actorRoleSnapshot:'DOCTOR',action:'CLINICAL_ROOM_WORKFLOW_PREPARED',targetType:'CLINICAL_RECORD',targetId:r._id.toHexString(),outcome:'SUCCESS',reason:null,correlationId,occurredAt:now,createdAt:now,metadata:{visitId,action,key:k,expectedVisitVersion}},{session});
      return state;
    },tx);
    if(op.state==='APPLIED')return op;
    if(op.state==='REJECTED')throw new ClinicalError('VERSION_CONFLICT','Yêu cầu đã bị từ chối. Tải lại và tạo yêu cầu mới.');
    // No network call inside a Mongo transaction. Same key/body can recover an ambiguous response.
    let response:Response,raw:unknown;
    try{
      response=await fetch(`${this.access.baseUrl}/internal/s3/queue/visits/${visitId}/${action==='PAUSE'?'pause':'resume'}`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(this.access.timeoutMs+5000),headers:{Authorization:`Bearer ${token}`,'X-SHMS-Service-Key':this.access.sharedKey,'Content-Type':'application/json','Idempotency-Key':k},body:JSON.stringify({expectedVersion:op.expectedVisitVersion})});
      if(!response.body||!response.headers.get('content-type')?.includes('application/json'))throw Error('response type');
      const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0;
      try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>32768){await reader.cancel();throw Error('response size');}chunks.push(value);}}finally{reader.releaseLock();}
      raw=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    }catch{throw new ClinicalError('ACCESS_UNAVAILABLE','Chưa xác định kết quả tạm dừng/khám tiếp. Tải lại rồi thử lại cùng yêu cầu.');}
    const result=raw as {data?:{action?:string;visitStatusAfter?:string;visitVersionAfter?:number;entry?:{id?:string;visitId?:string;facilityId?:string;patientId?:string;doctorId?:string;roomId?:string;status?:string;active?:boolean;serving?:boolean}};error?:{code?:string}}|null;
    if(!response.ok){
      // Only definitive S2 transaction rejections can release the fence. Auth/network failures may be ambiguous after a lost response.
      if(response.status===409&&['VERSION_CONFLICT','INVALID_VISIT_STATE','INVALID_QUEUE_STATE','QUEUE_ALREADY_ACTIVE','QUEUE_DATA_INCONSISTENT','QUEUE_DATE_MISMATCH','VERSION_LIMIT_REACHED','IDEMPOTENCY_CONFLICT'].includes(result?.error?.code??'')){
        const rejected:RoomWorkflowState={...op,state:'REJECTED'};
        await this.finish(c,op,rejected,correlationId);
        throw new ClinicalError('VERSION_CONFLICT','S2 từ chối chuyển trạng thái; tải lại lượt khám và kiểm tra hàng đợi.');
      }
      throw new ClinicalError('ACCESS_UNAVAILABLE','Chưa xác định kết quả từ S2; kiểm tra quyền hàng đợi/kết nối và thử lại đúng yêu cầu.');
    }
    const d=result?.data,e=d?.entry,expectedStatus=action==='PAUSE'?'WAITING_RESULTS':'WAITING';
    if(d?.action!==(action==='PAUSE'?'PAUSE_FOR_RESULTS':'RESUME_AFTER_RESULTS')||d.visitStatusAfter!==expectedStatus||d.visitVersionAfter!==op.expectedVisitVersion+1||!e||typeof e.id!=='string'||! /^[a-f0-9]{24}$/.test(e.id)||e.visitId!==visitId||e.facilityId!==c.actor.facilityId||e.patientId!==c.visit.patientId||e.doctorId!==c.actor.staffId||e.roomId!==c.visit.roomId||e.status!==(action==='PAUSE'?'DONE':'WAITING')||e.active!==(action==='RESUME')||e.serving!==false)throw new ClinicalError('ACCESS_UNAVAILABLE','Phản hồi S2 không hợp lệ; thử lại cùng yêu cầu.');
    const applied:RoomWorkflowState={...op,state:'APPLIED',minVisitVersion:op.expectedVisitVersion+1,queueEntryId:e.id,visitStatusAfter:expectedStatus};
    const done=await this.finish(c,op,applied,correlationId);
    if(done.state!=='APPLIED')throw new ClinicalError('VERSION_CONFLICT','Trạng thái yêu cầu cần đối soát');
    return done;
  }
  private async authorizeQueue(token:string,c:ClinicalContext,action:RoomAction){
    try{
      const res=await fetch(`${this.access.baseUrl}/internal/s3/queue/authorize/${action==='PAUSE'?'pause':'resume'}`,{redirect:'error',signal:AbortSignal.timeout(this.access.timeoutMs),headers:{Authorization:`Bearer ${token}`,'X-SHMS-Service-Key':this.access.sharedKey}});
      if(res.status===403)throw new ClinicalError('FORBIDDEN','Thiếu quyền tạm dừng/cấp lại số hàng đợi');
      if(!res.ok)throw Error('upstream');
      const body=await res.json() as {data?:{staffId?:string;facilityId?:string;accountId?:string}};
      if(body.data?.staffId!==c.actor.staffId||body.data.facilityId!==c.actor.facilityId||body.data.accountId!==c.actor.accountId)throw Error('actor mismatch');
    }catch(err){if(err instanceof ClinicalError)throw err;throw new ClinicalError('ACCESS_UNAVAILABLE','Chưa xác minh được quyền hàng đợi S2');}
  }
  private async finish(c:ClinicalContext,op:RoomWorkflowState,next:RoomWorkflowState,correlationId:string){
    return this.connection.transaction(async session=>{
      const db=this.db(),r=await this.record(c,session);
      if(!r||r.roomWorkflow?.key!==op.key)throw new ClinicalError('VERSION_CONFLICT','Yêu cầu đã thay đổi; tải lại');
      if(r.roomWorkflow.state!=='PENDING')return r.roomWorkflow;
      const change=await db.collection<ClinicalRecordDocument>('clinical_records').updateOne({_id:r._id,...this.filter(c),'roomWorkflow.key':op.key,'roomWorkflow.state':'PENDING'},{$set:{roomWorkflow:next}},{session});
      if(change.modifiedCount!==1)throw new ClinicalError('VERSION_CONFLICT','Yêu cầu vừa thay đổi');
      const now=new Date();await db.collection('audit_events').insertOne({_id:new Types.ObjectId(),facilityId:r.facilityId,actorId:new Types.ObjectId(c.actor.accountId),actorRoleSnapshot:'DOCTOR',action:'CLINICAL_ROOM_WORKFLOW_'+next.state,targetType:'CLINICAL_RECORD',targetId:r._id.toHexString(),outcome:next.state==='APPLIED'?'SUCCESS':'FAILURE',reason:null,correlationId,occurredAt:now,createdAt:now,metadata:{visitId:c.visit.id,action:op.action,key:op.key,visitVersionAfter:next.minVisitVersion,queueEntryId:next.queueEntryId}},{session});
      return next;
    },tx);
  }
}
