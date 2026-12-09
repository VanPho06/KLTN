/** SHMS_AI_JOURNEY_QUEUE_LIFECYCLE_V1 — scoped S2 evidence reader. */
import { Types, type ClientSession, type mongo } from 'mongoose';
import { verifyQueueLifecycle, QUEUE_HISTORY_EVENT_TYPES, type LifecycleQueue, type LifecycleVisit, type LifecycleEvent, type QueueHistoryProof } from '../../../../domain/journey/journey-queue-lifecycle.policy.js';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
import type { QueueEntryRecord } from '../models/queue-entry.model.js';
import type { VisitRecord } from '../models/visit.model.js';
import { readJourneyQueueDay } from './journey-s2-read.shared.js';
type Visit=VisitRecord & {_id:Types.ObjectId};
const id=(v:unknown)=>v instanceof Types.ObjectId?v.toHexString():'';
const time=(v:unknown)=>v instanceof Date?v.getTime():NaN;
const nullableTime=(v:unknown)=>v===null?null:time(v);
function queue(q:QueueEntryRecord):LifecycleQueue{return {
  id:id(q._id),facilityId:id(q.facilityId),visitId:id(q.visitId),patientId:id(q.patientId),doctorId:id(q.doctorId),roomId:id(q.roomId),
  serviceDate:q.serviceDate,timeZone:q.timeZone,queueId:q.queueId,ticketNumber:q.ticketNumber,version:q.version,status:q.status,active:q.active,serving:q.serving,
  checkedInAt:time(q.checkedInAt),calledAt:nullableTime(q.calledAt),inServiceAt:nullableTime(q.inServiceAt),completedAt:nullableTime(q.completedAt),absentAt:nullableTime(q.absentAt),
};}
function visit(v:Visit):LifecycleVisit{return {
  id:id(v._id),facilityId:id(v.facilityId),patientId:id(v.patientId),doctorId:id(v.assignment?.doctorId),roomId:id(v.assignment?.roomId),
  serviceDate:v.serviceDate,timeZone:v.timeZone,mode:v.mode,status:v.status,version:v.version,checkedInAt:time(v.reception?.checkedInAt),
  signedAt:nullableTime(v.clinicallyCompletedAt),completionSignedAt:nullableTime(v.clinicalCompletion?.signedAt??null),
  completionDoctorId:id(v.clinicalCompletion?.doctorId),completionEventId:v.clinicalCompletion?.eventId??'',
};}
/** Read only relevant evidence. Bound total rows; never truncate or use another service DB. */
export async function readJourneyQueueHistoryProofs(db:mongo.Db,facilityId:Types.ObjectId,day:string,rows:readonly QueueEntryRecord[],visits:readonly Visit[],now:Date,session?:ClientSession):Promise<QueueHistoryProof[]> {
  if(db.databaseName!=='shms_access')throw new CatalogError('CATALOG_STORAGE_NOT_READY','Queue history chỉ đọc S2');
  const groups=new Map<string,QueueEntryRecord[]>();
  for(const q of rows){const key=id(q.visitId);const list=groups.get(key)??[];list.push(q);groups.set(key,list);}
  const multi=[...groups.values()].filter(g=>g.length>1);
  if(!multi.length)return [];
  const relevant=multi.flat();
  if(relevant.length>1500)throw new CatalogError('CATALOG_STORAGE_NOT_READY','Quá giới hạn lịch sử hàng chờ');
  const opts={...(session?{session}:{}),maxTimeMS:5000};
  const events=await db.collection('queue_events').find({facilityId,queueEntryId:{$in:relevant.map(q=>q._id)},eventType:{$in:[...QUEUE_HISTORY_EVENT_TYPES]}},
    {...opts,projection:{queueEntryId:1,eventType:1,occurredAt:1,metadata:1}}).limit(relevant.length*5+1).toArray();
  if(events.length>relevant.length*5)throw new CatalogError('CATALOG_STORAGE_NOT_READY','Quá giới hạn bằng chứng hàng chờ');
  const byQueue=new Map<string,LifecycleEvent[]>();
  for(const e of events){const key=id(e.queueEntryId);const list=byQueue.get(key)??[];list.push({queueId:key,type:String(e.eventType),at:time(e.occurredAt),metadata:e.metadata&&typeof e.metadata==='object'?e.metadata as Record<string,unknown>:{}});byQueue.set(key,list);}
  const byVisit=new Map(visits.map(v=>[id(v._id),v]));
  return multi.map(g=>{const v=byVisit.get(id(g[0]?.visitId));const proof=verifyQueueLifecycle(g.map(queue),v?visit(v):undefined,g.flatMap(q=>byQueue.get(id(q._id))??[]),+now);
    if(g.some(q=>id(q.facilityId)!==id(facilityId)||q.serviceDate!==day)||v&&(id(v.facilityId)!==id(facilityId)||v.serviceDate!==day))return {...proof,latestQueueId:null,blockers:[...new Set([...proof.blockers,'S2_QUEUE_HISTORY_BINDING_INVALID'])]};
    return proof;
  });
}
/** Apply repeats the same multi-ticket proof within the guarded booking transaction. */
export async function assertJourneyQueueHistoryDay(db:mongo.Db,facilityId:Types.ObjectId,day:string,now:Date,session:ClientSession):Promise<void>{
  const rows=await readJourneyQueueDay(db,session,facilityId,day,1500,'id');
  const visits=await db.collection<Visit>('visits').find({facilityId,serviceDate:day},{session}).limit(1501).toArray();
  if(visits.length>1500)throw new CatalogError('CATALOG_STORAGE_NOT_READY','Quá giới hạn Visit của Journey');
  const proofs=await readJourneyQueueHistoryProofs(db,facilityId,day,rows,visits,now,session);
  const blockers=[...new Set(proofs.flatMap(p=>p.blockers))];
  if(blockers.length)throw new CatalogError('VERSION_CONFLICT',`AI_QUEUE_HISTORY_BLOCKED: ${blockers.join(',')}`);
}
