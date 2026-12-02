import { Types, type ClientSession, type mongo } from 'mongoose';
import type { CatalogActor } from '../../../../application/ports/catalog-authorization.port.js';
import type { QueueEntryView } from '../../../../application/ports/queue.repository.js';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
import { localDate } from '../../../../domain/scheduling/doctor-schedule.js';
import { roomQueueId, ticketDisplay } from '../../../../domain/queue/queue-entry.js';
import { QueueEntryModel, type QueueEntryRecord } from '../models/queue-entry.model.js';
import { wasPausedForResults } from './clinical-pause-evidence.js';
import type { VisitRecord } from '../models/visit.model.js';
export type StoredVisit = VisitRecord & { _id: Types.ObjectId };
export function assertNextVersion(value: number) {
  if (!Number.isSafeInteger(value) || value < 0 || value >= 2147483647) {
    throw new CatalogError('VERSION_LIMIT_REACHED', 'Version không thể tăng; cần đối soát');
  }
}
export function queueEntryView(e: QueueEntryRecord): QueueEntryView {
  return {
    id:e._id.toHexString(), facilityId:e.facilityId.toHexString(), visitId:e.visitId.toHexString(), visitCode:e.visitCode, patientId:e.patientId.toHexString(),
    roomId:e.roomId.toHexString(), doctorId:e.doctorId.toHexString(), queueId:e.queueId, serviceDate:e.serviceDate, timeZone:e.timeZone,
    roomCodeSnapshot:e.roomCodeSnapshot,roomNameSnapshot:e.roomNameSnapshot,ticketNumber:Number(e.ticketNumber),displayCode:e.displayCode,
    priorityClass:e.priorityClass,status:e.status,active:e.active,serving:e.serving,
    checkedInAt:e.checkedInAt.toISOString(),calledAt:e.calledAt?.toISOString()??null,inServiceAt:e.inServiceAt?.toISOString()??null,
    completedAt:e.completedAt?.toISOString()??null,absentAt:e.absentAt?.toISOString()??null,callCount:Number(e.callCount),version:Number(e.version),createdAt:e.createdAt.toISOString(),updatedAt:e.updatedAt.toISOString(),
  };
}
export async function activeFacility(db:mongo.Db,facilityId:Types.ObjectId,session:ClientSession) {
  const f=await db.collection('facilities').findOne({_id:facilityId,status:'ACTIVE'},{session});
  if(!f||typeof f.timezone!=='string'||!f.timezone)throw new CatalogError('FACILITY_NOT_AVAILABLE','Cơ sở chưa hoạt động');
  return f as typeof f & {timezone:string};
}
export async function activeQueueRoom(db:mongo.Db,facilityId:Types.ObjectId,roomId:Types.ObjectId,session:ClientSession) {
  const room=await db.collection('rooms').findOne({_id:roomId,facilityId,status:'ACTIVE',roomType:'CONSULTATION'},{session});
  if(!room||typeof room.roomCode!=='string'||!room.roomCode||typeof room.name!=='string'||!room.name)throw new CatalogError('INVALID_REFERENCE','Phòng khám chưa hoạt động hoặc thiếu mã/tên');
  return room as typeof room & {roomCode:string;name:string};
}
export async function recordQueueEvent(
  db:mongo.Db,session:ClientSession,actor:CatalogActor,entry:QueueEntryRecord,eventType:string,
  now:Date,correlationId:string,reason:string|null,metadata:Record<string,unknown>,
) {
  // queue_events.actorId là staffId; audit_events.actorId là accountId. Không ghi tên/triệu chứng vào log.
  await db.collection('queue_events').insertOne({
    _id:new Types.ObjectId(),facilityId:entry.facilityId,queueEntryId:entry._id,eventType,
    actorId:new Types.ObjectId(actor.staffId),occurredAt:now,createdAt:now,reason,
    metadata:{correlationId,actorAccountId:actor.accountId,...metadata},
  },{session});
  await db.collection('audit_events').insertOne({
    _id:new Types.ObjectId(),facilityId:entry.facilityId,actorId:new Types.ObjectId(actor.accountId),actorRoleSnapshot:'STAFF',
    action:`QUEUE_${eventType}`,targetType:'QUEUE_ENTRIES',targetId:entry._id.toHexString(),outcome:'SUCCESS',reason,
    correlationId,occurredAt:now,createdAt:now,metadata:{staffId:actor.staffId,visitId:entry.visitId.toHexString(),queueId:entry.queueId,ticketNumber:entry.ticketNumber,...metadata},
  },{session});
}

/** Reuse inside check-in or enqueue transaction. Caller must acquire catalog_write_guards first. */
export async function enqueueVisitInSession(
  db:mongo.Db,session:ClientSession,actor:CatalogActor,visit:StoredVisit,now:Date,correlationId:string,reason?:string,resume=false,
) {
  if(!session.inTransaction())throw new Error('Enqueue cần transaction');
  const facilityId=new Types.ObjectId(actor.facilityId);
  if(!visit.facilityId.equals(facilityId))throw new CatalogError('VISIT_NOT_FOUND','Không tìm thấy lượt khám trong cơ sở');
  const entries=db.collection<QueueEntryRecord>('queue_entries');
  if(await entries.findOne({facilityId,visitId:visit._id,active:true},{session}))throw new CatalogError('QUEUE_ALREADY_ACTIVE','Lượt khám đã có phiếu còn hiệu lực');
  if(visit.status!==(resume?'WAITING_RESULTS':'CHECKED_IN')||visit.mode!=='IN_PERSON'||!(visit.assignment.roomId instanceof Types.ObjectId))throw new CatalogError('INVALID_VISIT_STATE','Chỉ xếp hàng lượt khám trực tiếp CHECKED_IN có phòng');
  assertNextVersion(visit.version);
  const facility=await activeFacility(db,facilityId,session);
  if(visit.timeZone!==facility.timezone||visit.serviceDate!==localDate(now,facility.timezone))throw new CatalogError('QUEUE_DATE_MISMATCH','Chỉ xếp hàng đúng ngày lượt khám theo múi giờ cơ sở');
  const room=await activeQueueRoom(db,facilityId,visit.assignment.roomId,session);
  if(room.departmentId!=null&&(!(room.departmentId instanceof Types.ObjectId)||!room.departmentId.equals(visit.assignment.departmentId)))throw new CatalogError('INVALID_REFERENCE','Phòng không thuộc khoa của lượt khám');
  if(!await db.collection('departments').findOne({_id:visit.assignment.departmentId,facilityId,status:'ACTIVE'},{session})||
     !await db.collection('specialties').findOne({_id:visit.assignment.specialtyId,facilityId,departmentId:visit.assignment.departmentId,status:'ACTIVE'},{session}))throw new CatalogError('INVALID_REFERENCE','Khoa/chuyên khoa chưa hoạt động');
  const previous=await entries.find({facilityId,visitId:visit._id},{session}).sort({createdAt:-1,_id:-1}).limit(1).toArray();
  if(resume){
    if(!previous[0]||previous[0].status!=='DONE'||previous[0].active||previous[0].serving||!previous[0].patientId.equals(visit.patientId)||!previous[0].doctorId.equals(visit.assignment.doctorId)||!previous[0].roomId.equals(visit.assignment.roomId)||previous[0].serviceDate!==visit.serviceDate||previous[0].timeZone!==visit.timeZone||!await wasPausedForResults(db,session,previous[0]))throw new CatalogError('QUEUE_DATA_INCONSISTENT','Thiếu phiên khám đã tạm dừng hợp lệ');
  }else if(previous[0]) {
    if(previous[0].status!=='ABSENT' ||previous[0].active)throw new CatalogError('QUEUE_DATA_INCONSISTENT','Lượt có phiếu trước không phù hợp để cấp lại');
    if(!reason)throw new CatalogError('INVALID_INPUT','Người bệnh quay lại sau vắng cần lý do và phiếu mới');
  }
  const queueId=roomQueueId(room._id.toHexString()),serviceDate=visit.serviceDate;
  const filter={facilityId,queueId,serviceDate},counters=db.collection('queue_counters');
  const last=await entries.find(filter,{session}).sort({ticketNumber:-1}).limit(1).toArray();
  let counter=await counters.findOne(filter,{session});
  if(!counter){
    if(last.length)throw new CatalogError('QUEUE_DATA_INCONSISTENT','Có phiếu nhưng thiếu counter; không cấp lại từ 1');
    await counters.insertOne({_id:new Types.ObjectId(),...filter,nextNumber:1,version:0,createdAt:now,updatedAt:now},{session});
    counter=await counters.findOne(filter,{session});
  }
  if(!counter||!Number.isSafeInteger(counter.nextNumber)||counter.nextNumber<1||counter.nextNumber>2147483646||
     (last[0]&&counter.nextNumber<=last[0].ticketNumber))throw new CatalogError('QUEUE_DATA_INCONSISTENT','Bộ cấp số không hợp lệ');
  assertNextVersion(counter.version);
  // Trả document trước tăng: nextNumber là số cấp lần này. Cùng transaction với visit/entry/event.
  const before=await counters.findOneAndUpdate({_id:counter._id,...filter,version:counter.version,nextNumber:counter.nextNumber},
    {$inc:{nextNumber:1,version:1},$set:{updatedAt:now}},{session,returnDocument:'before',includeResultMetadata:false});
  if(!before)throw new CatalogError('VERSION_CONFLICT','Bộ cấp số đã thay đổi');
  const entry=new QueueEntryModel({
    _id:new Types.ObjectId(),facilityId,visitId:visit._id,visitCode:visit.visitCode,patientId:visit.patientId,
    roomId:room._id,doctorId:visit.assignment.doctorId,queueId,serviceDate,timeZone:facility.timezone,
    roomCodeSnapshot:room.roomCode,roomNameSnapshot:room.name,ticketNumber:before.nextNumber,displayCode:ticketDisplay(room.roomCode,before.nextNumber),
    priorityClass:'NORMAL',status:'WAITING',active:true,serving:false,checkedInAt:now,
    calledAt:null,inServiceAt:null,completedAt:null,absentAt:null,callCount:0,version:0,createdAt:now,updatedAt:now,
  });
  await entry.validate();
  const changed=await db.collection<StoredVisit>('visits').updateOne({_id:visit._id,facilityId,status:resume?'WAITING_RESULTS':'CHECKED_IN',version:visit.version},{$set:{status:'WAITING',updatedAt:now},$inc:{version:1}},{session});
  if(changed.modifiedCount!==1)throw new CatalogError('VERSION_CONFLICT','Lượt khám đã thay đổi');
  const stored=entry.toObject() as QueueEntryRecord;
  await entries.insertOne(stored,{session});
  await recordQueueEvent(db,session,actor,stored,'ENQUEUED',now,correlationId,reason??null,{previousEntryId:previous[0]?._id.toHexString()??null,visitVersionAfter:visit.version+1,...(resume?{resumeAfterResults:true}:{})});
  return {entry:stored,visitStatusAfter:'WAITING' as const,visitVersionAfter:visit.version+1};
}
// SHMS Clinical Pause Resume patch: v1
