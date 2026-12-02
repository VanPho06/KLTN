import { Types,type ClientSession,type mongo } from 'mongoose';
import type { CatalogActor } from '../../../../application/ports/catalog-authorization.port.js';
import type { QueueCommand } from '../../../../application/ports/queue.repository.js';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
import { localDate } from '../../../../domain/scheduling/doctor-schedule.js';
import { roomQueueId } from '../../../../domain/queue/queue-entry.js';
import { QueueEntryModel,type QueueEntryRecord } from '../models/queue-entry.model.js';
import { VisitModel } from '../models/visit.model.js';
import { activeFacility,activeQueueRoom,assertNextVersion,enqueueVisitInSession,recordQueueEvent,type StoredVisit } from './queue-transaction.js';
export async function transitionClinicalQueue(db:mongo.Db,session:ClientSession,actor:CatalogActor,c:QueueCommand,now:Date,correlationId:string){
  if(!session.inTransaction())throw Error('QUEUE_TRANSITION_REQUIRES_TRANSACTION');
  const facilityId=new Types.ObjectId(actor.facilityId),visits=db.collection<StoredVisit>('visits'),entries=db.collection<QueueEntryRecord>('queue_entries');
  const v=await visits.findOne({_id:new Types.ObjectId(c.targetId),facilityId},{session});
  if(!v||v.assignment.doctorId.toHexString()!==actor.staffId)throw new CatalogError('VISIT_NOT_FOUND','Không tìm thấy lượt được phân công');
  if(actor.jobType!=='DOCTOR')throw new CatalogError('FORBIDDEN','Chỉ bác sĩ được phân công');
  if(v.version!==c.expectedVersion)throw new CatalogError('VERSION_CONFLICT','Lượt khám đã thay đổi');
  if(v.mode!=='IN_PERSON'||!v.assignment.roomId||v.clinicallyCompletedAt||v.closedAt||v.cancelledAt||v.cancelReason||v.clinicalCompletion)throw new CatalogError('INVALID_VISIT_STATE','Không thể tạm dừng/khám tiếp lượt đã kết thúc');
  await new VisitModel(v).validate();assertNextVersion(v.version);
  const facility=await activeFacility(db,facilityId,session);
  if(v.timeZone!==facility.timezone||v.serviceDate!==localDate(now,facility.timezone))throw new CatalogError('QUEUE_DATE_MISMATCH','Chỉ hỗ trợ tạm dừng/khám tiếp cùng ngày');
  await activeQueueRoom(db,facilityId,v.assignment.roomId,session);
  if(c.action==='RESUME_AFTER_RESULTS'){
    if(v.status!=='WAITING_RESULTS')throw new CatalogError('INVALID_VISIT_STATE','Lượt không chờ kết quả');
    if(await entries.countDocuments({facilityId,visitId:v._id},{session})>=100)throw new CatalogError('QUEUE_DATA_INCONSISTENT','Lịch sử hàng đợi vượt giới hạn');
    return enqueueVisitInSession(db,session,actor,v,now,correlationId,'Quay lại khám sau CLS',true);
  }
  if(c.action!=='PAUSE_FOR_RESULTS'||v.status!=='IN_EXAMINATION')throw new CatalogError('INVALID_VISIT_STATE','Lượt không đang khám');
  const rows=await entries.find({facilityId,visitId:v._id},{session}).sort({createdAt:-1,_id:-1}).limit(101).toArray();
  const active=rows.filter(x=>x.active||x.serving),e=rows[0];
  if(rows.length>=100||!e||!['IN_SERVICE','DONE'].includes(e.status)||active.length!==(e.status==='IN_SERVICE'?1:0)||e.status==='IN_SERVICE'&&(!e.active||!e.serving)||!e.patientId.equals(v.patientId)||!e.doctorId.equals(v.assignment.doctorId)||!e.roomId.equals(v.assignment.roomId)||e.queueId!==roomQueueId(e.roomId.toHexString())||e.serviceDate!==v.serviceDate||e.timeZone!==v.timeZone||!e.inServiceAt||!e.calledAt||e.inServiceAt<e.calledAt||e.calledAt<e.checkedInAt||e.inServiceAt>now||e.absentAt||e.status==='DONE'&&(!e.completedAt||e.completedAt<e.inServiceAt||e.completedAt>now))throw new CatalogError('QUEUE_DATA_INCONSISTENT','Không tìm thấy phiên phục vụ hợp lệ để tạm dừng');
  await new QueueEntryModel(e).validate();
  let next=e;
  if(e.status==='IN_SERVICE'){
    assertNextVersion(e.version);next={...e,status:'DONE',active:false,serving:false,completedAt:now,updatedAt:now,version:e.version+1};
    await new QueueEntryModel(next).validate();
    const changed=await entries.updateOne({_id:e._id,facilityId,status:'IN_SERVICE',version:e.version},{$set:{status:'DONE',active:false,serving:false,completedAt:now,updatedAt:now},$inc:{version:1}},{session});
    if(changed.modifiedCount!==1)throw new CatalogError('VERSION_CONFLICT','Phiếu hàng đợi đã thay đổi');
  }
  const changed=await visits.updateOne({_id:v._id,facilityId,status:'IN_EXAMINATION',version:v.version},{$set:{status:'WAITING_RESULTS',updatedAt:now},$inc:{version:1}},{session});
  if(changed.modifiedCount!==1)throw new CatalogError('VERSION_CONFLICT','Lượt khám đã thay đổi');
  await recordQueueEvent(db,session,actor,next,'PAUSED_FOR_RESULTS',now,correlationId,'Chờ kết quả CLS',{beforeVersion:e.version,afterVersion:next.version,visitStatusAfter:'WAITING_RESULTS',visitVersionAfter:v.version+1,completionScope:'ROOM_SERVICE'});
  return {entry:next,visitStatusAfter:'WAITING_RESULTS' as const,visitVersionAfter:v.version+1};
}
