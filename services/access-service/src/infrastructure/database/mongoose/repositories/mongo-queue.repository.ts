import { transitionClinicalQueue } from './clinical-queue-transition.js';
import { allowNewQueueMutation } from '../../../../domain/reception/visit-completion-readiness.policy.js';
import { createHash, randomUUID } from 'node:crypto';
import { Types,mongo,type Connection } from 'mongoose';
import type { CatalogActor } from '../../../../application/ports/catalog-authorization.port.js';
import type { QueueCommand, QueueQuery, QueueRepository, QueueMutationSummary, QueueMutationResult, QueueEventView, QueueRoomOverview } from '../../../../application/ports/queue.repository.js';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
import { assertAssignedDoctor, roomCanCall } from '../../../../application/usecases/front-desk-scope.js';
import { localDate } from '../../../../domain/scheduling/doctor-schedule.js';
import { roomQueueId } from '../../../../domain/queue/queue-entry.js';
import { QueueEntryModel,type QueueEntryRecord } from '../models/queue-entry.model.js';
import { enqueueVisitInSession,queueEntryView,activeFacility,activeQueueRoom,assertNextVersion,recordQueueEvent,type StoredVisit } from './queue-transaction.js';
interface Receipt {
  _id:Types.ObjectId;facilityId:Types.ObjectId;actorAccountId:Types.ObjectId;idempotencyKey:string;
  requestHash:string;summary:QueueMutationSummary;createdAt:Date;
}
function hash(c:QueueCommand){
  // Keep the S2.10 hash unchanged: already committed receipts must remain replayable.
  if(c.action==='COMPLETE_SERVICE'){
    return createHash('sha256').update(JSON.stringify([
      'shms:queue:complete-service:v1',c.targetId,c.expectedVersion,c.expectedVisitVersion,
    ])).digest('hex');
  }
  return createHash('sha256').update(JSON.stringify(['shms:queue:v1',c.action,c.targetId,c.expectedVersion??null,c.serviceDate??null,c.reason??null])).digest('hex');
}
export class MongoQueueRepository implements QueueRepository {
  constructor(private readonly connection:Connection,private readonly clock:()=>Date=()=>new Date()){}
  private db(){const db=this.connection.db;if(!db||db.databaseName!=='shms_access')throw new CatalogError('CATALOG_STORAGE_NOT_READY','Storage S2 chưa sẵn sàng');return db;}
  async execute(actor:CatalogActor,c:QueueCommand,correlationId:string):Promise<QueueMutationResult>{
    const db=this.db(),facilityId=new Types.ObjectId(actor.facilityId),actorAccountId=new Types.ObjectId(actor.accountId);
    const receiptFilter={facilityId,actorAccountId,idempotencyKey:c.idempotencyKey};
    const result=(r:Receipt):QueueMutationResult=>{
      if(r.requestHash!==hash(c))throw new CatalogError('IDEMPOTENCY_CONFLICT','Key đã dùng cho thao tác hàng đợi khác');assertAssignedDoctor(actor,r.summary.entry.doctorId);return {summary:r.summary,replayed:true};
    };
    // Authorization already ran in application. No new state change or event on replay.
    const found=await db.collection<Receipt>('queue_operation_requests').findOne(receiptFilter,{maxTimeMS:2000});
    if(found)return result(found);
    if(!allowNewQueueMutation(c.action))throw new CatalogError('INVALID_QUEUE_STATE','Kết thúc phục vụ thủ công không còn được hỗ trợ. Hãy ký phiếu khám hoặc tạm dừng chờ CLS tại S3.');
    try{
      return await this.connection.transaction(async session=>{
        const now=this.clock();
        const g=await db.collection('catalog_write_guards').updateOne({_id:facilityId},{$set:{changeToken:randomUUID(),updatedAt:now}},{session});
        if(g.matchedCount!==1)throw new CatalogError('CATALOG_STORAGE_NOT_READY','Chạy db:indexes S2.10');
        const facility=await activeFacility(db,facilityId,session);
        const old=await db.collection<Receipt>('queue_operation_requests').findOne(receiptFilter,{session});if(old)return result(old);
        const operationId=new Types.ObjectId(),entries=db.collection<QueueEntryRecord>('queue_entries');
        let summary:QueueMutationSummary;
        if(c.action==='PAUSE_FOR_RESULTS'||c.action==='RESUME_AFTER_RESULTS'){
          const r=await transitionClinicalQueue(db,session,actor,c,now,correlationId);
          summary={operationId:operationId.toHexString(),action:c.action,entry:queueEntryView(r.entry),visitStatusAfter:r.visitStatusAfter,visitVersionAfter:r.visitVersionAfter};
        }else if(c.action==='ENQUEUE'){
          const v=await db.collection<StoredVisit>('visits').findOne({_id:new Types.ObjectId(c.targetId),facilityId},{session});
          if(!v)throw new CatalogError('VISIT_NOT_FOUND','Không tìm thấy lượt khám trong cơ sở');
          assertAssignedDoctor(actor,v.assignment.doctorId.toHexString());
          if(v.version!==c.expectedVersion)throw new CatalogError('VERSION_CONFLICT','Version lượt khám đã thay đổi');
          const r=await enqueueVisitInSession(db,session,actor,v,now,correlationId,c.reason);
          summary={operationId:operationId.toHexString(),action:c.action,entry:queueEntryView(r.entry),visitStatusAfter:r.visitStatusAfter,visitVersionAfter:r.visitVersionAfter};
        }else{
          let e:QueueEntryRecord|null;
          if(c.action==='CALL_NEXT'){
            if(c.serviceDate!==localDate(now,facility.timezone))throw new CatalogError('QUEUE_DATE_MISMATCH','Chỉ gọi hàng đợi hôm nay theo múi giờ cơ sở');
            const roomId=new Types.ObjectId(c.targetId);await activeQueueRoom(db,facilityId,roomId,session);
            const f={facilityId,queueId:roomQueueId(c.targetId),serviceDate:c.serviceDate};
            if(await entries.findOne({...f,serving:true},{session}))throw new CatalogError('QUEUE_ROOM_BUSY','Phòng đang có phiếu CALLED hoặc IN_SERVICE');
            const rows=await entries.find({...f,status:'WAITING',active:true},{session}).sort({ticketNumber:1,_id:1}).limit(1).toArray();
            e=rows[0]??null;if(!e)throw new CatalogError('QUEUE_EMPTY','Chưa có người bệnh chờ trong hàng đợi này');
          }else{
            e=await entries.findOne({_id:new Types.ObjectId(c.targetId),facilityId},{session});
            if(!e)throw new CatalogError('QUEUE_ENTRY_NOT_FOUND','Không tìm thấy phiếu trong cơ sở');
            if(e.version!==c.expectedVersion)throw new CatalogError('VERSION_CONFLICT','Phiếu đã thay đổi; tải lại');
          }
          // Enforce scope after selecting the true room FIFO head, never filter the head by doctor.
          assertAssignedDoctor(actor,e.doctorId.toHexString());
          if(e.timeZone!==facility.timezone||e.serviceDate!==localDate(now,facility.timezone))throw new CatalogError('QUEUE_DATE_MISMATCH','Chỉ thao tác hàng đợi trong đúng ngày');
          const required=c.action==='CALL_NEXT'?'WAITING':c.action==='COMPLETE_SERVICE'?'IN_SERVICE':'CALLED';
          if(e.status!==required||!e.active)throw new CatalogError('INVALID_QUEUE_STATE',`Thao tác cần phiếu ${required}`);
          try{await new QueueEntryModel(e).validate();}catch{throw new CatalogError('QUEUE_DATA_INCONSISTENT','Cấu trúc phiếu không hợp lệ');}
          assertNextVersion(e.version);
          const v=await db.collection<StoredVisit>('visits').findOne({_id:e.visitId,facilityId},{session});
          if(!v||v.mode!=='IN_PERSON'||!v.patientId.equals(e.patientId)||!v.assignment.doctorId.equals(e.doctorId)||!v.assignment.roomId?.equals(e.roomId)||v.serviceDate!==e.serviceDate||v.timeZone!==e.timeZone||e.queueId!==roomQueueId(e.roomId.toHexString()))throw new CatalogError('QUEUE_DATA_INCONSISTENT','Phiếu và lượt khám không khớp; cần đối soát');
          const completing=c.action==='COMPLETE_SERVICE';
          if(completing&&v.version!==c.expectedVisitVersion)throw new CatalogError('VERSION_CONFLICT','Version lượt khám đã thay đổi; tải lại cả lượt khám và phiếu');
          const requiredVisitStatus=completing?'IN_EXAMINATION':'WAITING';
          if(v.status!==requiredVisitStatus)throw new CatalogError(completing?'INVALID_VISIT_STATE':'QUEUE_DATA_INCONSISTENT',`Lượt khám phải ở trạng thái ${requiredVisitStatus}`);
          if((c.action==='START_SERVICE'||completing)&&actor.staffId!==e.doctorId.toHexString())throw new CatalogError('FORBIDDEN','Chỉ bác sĩ được phân công được bắt đầu hoặc kết thúc phục vụ');
          if(completing){
            if(!(e.inServiceAt instanceof Date)||e.inServiceAt.getTime()>now.getTime()||e.completedAt!=null||e.absentAt!=null||v.clinicallyCompletedAt!=null||v.closedAt!=null||v.cancelledAt!=null||v.cancelReason!=null){
              throw new CatalogError('QUEUE_DATA_INCONSISTENT','Mốc thời gian/trạng thái kết thúc không nhất quán; cần đối soát');
            }
          }
          if(c.action==='START_SERVICE'&&await entries.findOne({facilityId,serviceDate:e.serviceDate,doctorId:e.doctorId,status:'IN_SERVICE'},{session}))throw new CatalogError('QUEUE_DOCTOR_BUSY','Bác sĩ đang phục vụ một lượt khác trong ngày');
          await activeQueueRoom(db,facilityId,e.roomId,session);
          const next:QueueEntryRecord={...e,version:e.version+1,updatedAt:now};
          let eventType:string;let visitStatus:StoredVisit['status']=v.status,visitVersion=v.version;
          if(c.action==='CALL_NEXT'||c.action==='RECALL'){
            if(!Number.isSafeInteger(e.callCount)||e.callCount<0||e.callCount>=2147483646)throw new CatalogError('QUEUE_DATA_INCONSISTENT','Số lần gọi không hợp lệ');
            next.status='CALLED';next.serving=true;next.calledAt=now;next.callCount=e.callCount+1;eventType=c.action==='CALL_NEXT'?'CALLED':'RECALLED';
          }else{
            assertNextVersion(v.version);
            if(c.action==='MARK_ABSENT'){
              next.status='ABSENT';next.active=false;next.serving=false;next.absentAt=now;visitStatus='CHECKED_IN';eventType='MARKED_ABSENT';
            }else if(completing){
              // Room occupancy ends here. Clinical completion belongs to the later S3 workflow.
              next.status='DONE';next.active=false;next.serving=false;next.completedAt=now;eventType='COMPLETED';
            }else{
              next.status='IN_SERVICE';next.serving=true;next.inServiceAt=now;visitStatus='IN_EXAMINATION';eventType='SERVICE_STARTED';
            }
            // COMPLETE_SERVICE only touches the visit version/time; it never signs or closes a visit.
            const visitFields=completing?{updatedAt:now}:{status:visitStatus,updatedAt:now};
            const update=await db.collection<StoredVisit>('visits').updateOne({_id:v._id,facilityId,version:v.version,status:requiredVisitStatus},{$set:visitFields,$inc:{version:1}},{session});
            if(update.modifiedCount!==1)throw new CatalogError('VERSION_CONFLICT','Lượt khám đã thay đổi');visitVersion++;
          }
          await new QueueEntryModel(next).validate();
          const { _id, ...fields }=next;
          const change=await entries.updateOne({_id:e._id,facilityId,status:e.status,version:e.version},{$set:fields},{session});
          if(change.modifiedCount!==1)throw new CatalogError('VERSION_CONFLICT','Phiếu đã thay đổi');
          await recordQueueEvent(db,session,actor,next,eventType,now,correlationId,c.reason??null,{beforeVersion:e.version,afterVersion:next.version,visitStatusAfter:visitStatus,visitVersionAfter:visitVersion,callCount:next.callCount,...(completing?{completionScope:'ROOM_SERVICE',visitVersionBefore:v.version}: {})});
          summary={operationId:operationId.toHexString(),action:c.action,entry:queueEntryView(next),visitStatusAfter:visitStatus,visitVersionAfter:visitVersion};
        }
        await db.collection<Receipt>('queue_operation_requests').insertOne({_id:operationId,...receiptFilter,requestHash:hash(c),summary,createdAt:now},{session});
        return {summary,replayed:false};
      },{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000});
    }catch(error:unknown){
      if(error instanceof mongo.MongoServerError&&error.code===11000){
        if(error.keyPattern?.actorAccountId===1&&error.keyPattern?.idempotencyKey===1){const r=await db.collection<Receipt>('queue_operation_requests').findOne(receiptFilter);if(r)return result(r);}
        throw new CatalogError('QUEUE_DATA_INCONSISTENT','Xung đột unique hàng đợi; tải lại và đối soát, không cấp số thủ công');
      }
      throw error;
    }
  }
  async overview(facilityId:string,serviceDate:string,doctorId?:string):Promise<QueueRoomOverview[]> {
    const sentinel=2147483647;
    const own=doctorId?{$eq:['$doctorId',new Types.ObjectId(doctorId)]}:{$literal:true};
    const waiting={$and:[{$eq:['$status','WAITING']},{$eq:['$active',true]}]};
    const count=(status:string)=>({$sum:{$cond:[{$and:[own,{$eq:['$status',status]}]},1,0]}});
    type Group={_id:Types.ObjectId;roomName:string;roomCode:string;total:number;waiting:number;called:number;inService:number;done:number;absent:number;cancelled:number;currentCode:string|null;busy:number;head:number;ownHead:number};
    const rows=await this.db().collection<QueueEntryRecord>('queue_entries').aggregate<Group>([
      {$match:{facilityId:new Types.ObjectId(facilityId),serviceDate}},
      {$group:{_id:'$roomId',roomName:{$first:'$roomNameSnapshot'},roomCode:{$first:'$roomCodeSnapshot'},total:{$sum:{$cond:[own,1,0]}},
        waiting:count('WAITING'),called:count('CALLED'),inService:count('IN_SERVICE'),done:count('DONE'),absent:count('ABSENT'),cancelled:count('CANCELLED'),
        currentCode:{$max:{$cond:[{$and:[own,{$eq:['$serving',true]}]},'$displayCode',null]}},
        busy:{$max:{$cond:[{$eq:['$serving',true]},1,0]}},head:{$min:{$cond:[waiting,'$ticketNumber',sentinel]}},ownHead:{$min:{$cond:[{$and:[own,waiting]},'$ticketNumber',sentinel]}}}},
      {$match:{total:{$gt:0}}},{$sort:{_id:1}},{$limit:1001}
    ],{maxTimeMS:3000}).toArray();
    if(rows.length>1000)throw new CatalogError('INVALID_INPUT','Tổng quan vượt 1000 phòng; cần thu hẹp phạm vi');
    return rows.map(r=>({roomId:r._id.toHexString(),roomName:r.roomName,roomCode:r.roomCode,currentCode:r.currentCode??null,
      counts:{WAITING:r.waiting,CALLED:r.called,IN_SERVICE:r.inService,DONE:r.done,ABSENT:r.absent,CANCELLED:r.cancelled},
      canCall:roomCanCall(r.busy===1,r.head,r.ownHead,sentinel)}));
  }
  async detail(facilityId:string,id:string){
    const e=await this.db().collection<QueueEntryRecord>('queue_entries').findOne({_id:new Types.ObjectId(id),facilityId:new Types.ObjectId(facilityId)},{maxTimeMS:2000});return e?queueEntryView(e):null;
  }
  async listRoom(facilityId:string,roomId:string,q:QueueQuery){
    const db=this.db(),f=new Types.ObjectId(facilityId),r=new Types.ObjectId(roomId);
    if(!q.serviceDate)throw new CatalogError('INVALID_INPUT','Thiếu serviceDate');
    if(!await db.collection('rooms').findOne({_id:r,facilityId:f},{maxTimeMS:2000}))throw new CatalogError('CATALOG_NOT_FOUND','Không tìm thấy phòng trong cơ sở');
    const rows=await db.collection<QueueEntryRecord>('queue_entries').find({facilityId:f,queueId:roomQueueId(roomId),serviceDate:q.serviceDate,...(q.status?{status:q.status}:{}),...(q.doctorId?{doctorId:new Types.ObjectId(q.doctorId)}:{})},{maxTimeMS:2000}).sort({ticketNumber:1,_id:1}).skip((q.page-1)*q.limit).limit(q.limit+1).toArray();
    return {items:rows.slice(0,q.limit).map(queueEntryView),hasMore:rows.length>q.limit};
  }
  async listVisit(facilityId:string,visitId:string,q:QueueQuery){
    const db=this.db(),f=new Types.ObjectId(facilityId),v=new Types.ObjectId(visitId);
    if(!await db.collection('visits').findOne({_id:v,facilityId:f,...(q.doctorId?{'assignment.doctorId':new Types.ObjectId(q.doctorId)}:{})},{maxTimeMS:2000}))throw new CatalogError('VISIT_NOT_FOUND','Không tìm thấy lượt khám trong cơ sở');
    const rows=await db.collection<QueueEntryRecord>('queue_entries').find({facilityId:f,visitId:v,...(q.doctorId?{doctorId:new Types.ObjectId(q.doctorId)}:{})},{maxTimeMS:2000}).sort({createdAt:-1,_id:-1}).skip((q.page-1)*q.limit).limit(q.limit+1).toArray();
    return {items:rows.slice(0,q.limit).map(queueEntryView),hasMore:rows.length>q.limit};
  }
  async events(facilityId:string,id:string,q:QueueQuery){
    if(!await this.detail(facilityId,id))throw new CatalogError('QUEUE_ENTRY_NOT_FOUND','Không tìm thấy phiếu');
    const rows=await this.db().collection('queue_events').find({facilityId:new Types.ObjectId(facilityId),queueEntryId:new Types.ObjectId(id)},{maxTimeMS:2000}).sort({occurredAt:1,_id:1}).skip((q.page-1)*q.limit).limit(q.limit+1).toArray();
    return {items:rows.slice(0,q.limit).map(e=>({id:e._id.toHexString(),queueEntryId:e.queueEntryId.toHexString(),eventType:e.eventType,actorId:e.actorId?.toHexString()??null,occurredAt:e.occurredAt.toISOString(),reason:e.reason??null,metadata:e.metadata??{}} as QueueEventView)),hasMore:rows.length>q.limit};
  }
}
// SHMS Clinical Pause Resume patch: v1
