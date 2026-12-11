import { Types,type mongo,type ClientSession } from 'mongoose';
import { CONSUMER_NAME } from '@shms/clinical-events';
import type { CatalogActor } from '../../../../application/ports/catalog-authorization.port.js';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
import { assertAssignedDoctor } from '../../../../application/usecases/front-desk-scope.js';
import { assessLocalCompletion } from '../../../../domain/reception/visit-completion-readiness.policy.js';
import { readJourneyQueueHistoryProofs } from './journey-queue-lifecycle.read.js';
import type { VisitRecord } from '../models/visit.model.js';
import type { QueueEntryRecord } from '../models/queue-entry.model.js';
const millis=(v:unknown)=>v instanceof Date?v.getTime():NaN;
const hex=(v:unknown)=>v instanceof Types.ObjectId?v.toHexString():'';
/** S2 read-only evidence. No external service database access. */
export async function readLocalVisitCompletion(db:mongo.Db,session:ClientSession,actor:CatalogActor,visitId:string,now:Date,includeSourceProof=false){
  if(db.databaseName!=='shms_access')throw new CatalogError('CATALOG_STORAGE_NOT_READY','Sai storage S2');
  const F=new Types.ObjectId(actor.facilityId),V=new Types.ObjectId(visitId);
  const v=await db.collection<VisitRecord&{_id:Types.ObjectId}>('visits').findOne({_id:V,facilityId:F},{session,maxTimeMS:3000});
  if(!v)throw new CatalogError('VISIT_NOT_FOUND','Không tìm thấy lượt khám');
  assertAssignedDoctor(actor,hex(v.assignment.doctorId));
  const qs=await db.collection<QueueEntryRecord>('queue_entries').find({facilityId:F,visitId:V},{session,maxTimeMS:3000}).limit(101).toArray();
  if(qs.length>100)throw new CatalogError('CATALOG_STORAGE_NOT_READY','Lịch sử hàng chờ vượt giới hạn');
  const c=v.clinicalCompletion;
  const receipt=c?.eventId?await db.collection('inbox_events').findOne({facilityId:F,consumerName:CONSUMER_NAME,eventId:c.eventId,status:'PROCESSED'},{session,maxTimeMS:3000}):null;
  const p=receipt?.envelope?.payload;
  const signedEvidence=!!c&&!!receipt&&!!p&&receipt.producerService==='clinical-service'&&p.visitId===visitId&&p.facilityId===actor.facilityId&&p.patientId===hex(v.patientId)&&p.doctorId===hex(v.assignment.doctorId)&&p.clinicalRecordId===hex(c.clinicalRecordId)&&p.signedVersionId===hex(c.signedVersionId)&&Date.parse(p.signedAt)===millis(c.signedAt)&&millis(c.signedAt)===millis(v.clinicallyCompletedAt)&&hex(c.doctorId)===hex(v.assignment.doctorId)&&Number.isSafeInteger(receipt.result?.visitVersionAfter)&&receipt.result.visitVersionAfter<=v.version;
  let queueEvidence=false;
  const q=qs.length===1?qs[0]:undefined;
  if(q){
    const event=await db.collection('queue_events').find({facilityId:F,queueEntryId:q._id,eventType:{$in:['COMPLETED','COMPLETED_BY_CLINICAL_SIGNATURE','PAUSED_FOR_RESULTS']}},{session,maxTimeMS:3000}).limit(4).toArray();
    const e=event.length===1?event[0]:undefined;
    const terminal=!!e&&millis(e.occurredAt)===millis(q.completedAt)&&e.metadata?.afterVersion===q.version&&((e.eventType==='COMPLETED_BY_CLINICAL_SIGNATURE'&&e.metadata?.completionScope==='CLINICAL_SIGNATURE'&&e.metadata?.eventId===c?.eventId&&e.metadata?.signedBy===hex(v.assignment.doctorId)&&millis(q.completedAt)===millis(v.clinicallyCompletedAt))||(e.eventType==='COMPLETED'&&e.metadata?.completionScope==='ROOM_SERVICE'&&e.metadata?.visitStatusAfter==='IN_EXAMINATION'&&Number.isSafeInteger(e.metadata?.visitVersionAfter)&&e.metadata.visitVersionAfter<v.version));
    queueEvidence=terminal&&q.status==='DONE'&&!q.active&&!q.serving&&q.serviceDate===v.serviceDate&&q.timeZone===v.timeZone&&hex(q.patientId)===hex(v.patientId)&&hex(q.doctorId)===hex(v.assignment.doctorId)&&hex(q.roomId)===hex(v.assignment.roomId)&&millis(q.checkedInAt)>=millis(v.reception.checkedInAt)&&millis(q.inServiceAt)>=millis(q.checkedInAt)&&millis(q.completedAt)>=millis(q.inServiceAt)&&millis(q.completedAt)<=millis(v.clinicallyCompletedAt)&&receipt?.result?.queueEntryId===hex(q._id);
  }else if(qs.length>1){
    const proofs=await readJourneyQueueHistoryProofs(db,F,v.serviceDate,qs,[v],now,session);
    queueEvidence=proofs.length===1&&proofs[0]?.blockers.length===0&&proofs[0]?.latestQueueId===receipt?.result?.queueEntryId;
  }
  const checked=assessLocalCompletion({status:v.status,mode:v.mode,version:v.version,checkedInAt:millis(v.reception.checkedInAt),signedAt:v.clinicallyCompletedAt===null?null:millis(v.clinicallyCompletedAt),closedAt:v.closedAt===null?null:millis(v.closedAt),cancelled:v.cancelledAt!=null||v.cancelReason!=null,signedEvidence,queueCount:qs.length,activeQueueCount:qs.filter(q=>q.active||q.serving||['WAITING','CALLED','IN_SERVICE'].includes(q.status)).length,queueEvidence},+now);
  return {...checked,visitId,patientId:hex(v.patientId),visitStatus:v.status,version:v.version,queueCount:qs.length,signedEvidence,queueEvidence,checkedAt:now.toISOString(),scope:'S2_LOCAL_ONLY' as const,
    ...(includeSourceProof&&checked.localReady&&c?{sourceProof:{facilityId:actor.facilityId,visitId,patientId:hex(v.patientId),doctorId:hex(v.assignment.doctorId),requesterAccountId:actor.accountId,serviceId:hex(v.serviceId),clinicalRecordId:hex(c.clinicalRecordId),signedVersionId:hex(c.signedVersionId),signedAt:c.signedAt.toISOString(),checkedInAt:v.reception.checkedInAt.toISOString(),visitVersion:v.version,visitStatus:v.status}}:{})};
}
