import { Types, type mongo, type ClientSession } from 'mongoose';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
import { CAPACITY_STATUSES } from '../../../../domain/scheduling/appointment.js';
import { releasedForFuture, minuteBusyIntervals, type PatientAvailabilityEvidence } from '../../../../domain/journey/patient-availability.policy.js';
import type { AppointmentRecord } from '../models/appointment.model.js';
import type { VisitRecord } from '../models/visit.model.js';
import type { QueueEntryRecord } from '../models/queue-entry.model.js';
import { readJourneyQueueHistoryProofs } from './journey-queue-lifecycle.read.js';

type Appointment=AppointmentRecord & {_id:Types.ObjectId};
type Visit=VisitRecord & {_id:Types.ObjectId};
const same=(a:unknown,b:unknown):boolean=>a instanceof Types.ObjectId&&b instanceof Types.ObjectId&&a.equals(b);
const ms=(v:unknown):number=>v instanceof Date?v.getTime():NaN;
const MAX=200;
/** Read S2 only; use the caller's transaction when booking, and a read snapshot for preview. */
export async function readPatientAppointmentBlocks(db:mongo.Db,facilityId:Types.ObjectId,patientId:Types.ObjectId,
  from:Date,to:Date,now:Date,session?:ClientSession,excludeId?:Types.ObjectId):Promise<Appointment[]> {
  if(![from,to,now].every(x=>Number.isFinite(ms(x)))||+from>=+to)
    throw new CatalogError('INVALID_INPUT','Khoảng thời gian bệnh nhân không hợp lệ');
  const opts={...(session?{session}:{}),maxTimeMS:3000};
  const rows=await db.collection<Appointment>('appointments').find({facilityId,patientId,
    status:{$in:[...CAPACITY_STATUSES]},startAt:{$lt:to},endAt:{$gt:from},
    ...(excludeId?{_id:{$ne:excludeId}}:{})},opts).sort({startAt:1,_id:1}).limit(MAX+1).toArray();
  if(rows.length>MAX)throw new CatalogError('CATALOG_STORAGE_NOT_READY','Quá giới hạn kiểm tra lịch bệnh nhân; cần đối soát');
  const blocks:Appointment[]=[];
  for(const a of rows){
    if(!Number.isFinite(ms(a.startAt))||!Number.isFinite(ms(a.endAt))||+a.startAt>=+a.endAt)
      throw new CatalogError('APPOINTMENT_DATA_INCONSISTENT','Lịch bệnh nhân có thời gian không hợp lệ');
    // NO_SHOW is not patient occupancy. Preserve original slot accounting. Contradictory check-in stays blocked.
    if(a.status==='NO_SHOW'&&a.checkedInAt==null)continue;
    if(!['CHECKED_IN','COMPLETED'].includes(a.status)||a.mode!=='IN_PERSON'){blocks.push(a);continue;}
    const visits=await db.collection<Visit>('visits').find({facilityId,appointmentId:a._id},opts).limit(2).toArray();
    const v=visits[0];
    if(visits.length!==1||!v||!same(v.patientId,patientId)||v.mode!=='IN_PERSON'||
      !same(v.assignment?.doctorId,a.practitionerId)||!same(v.assignment?.specialtyId,a.specialtyId)||
      !same(v.serviceId,a.serviceId)||!v.clinicalCompletion||
      !same(v.clinicalCompletion.doctorId,a.practitionerId)||
      ms(v.clinicallyCompletedAt)!==ms(v.clinicalCompletion.signedAt)||
      ms(a.checkedInAt)!==ms(v.reception?.checkedInAt)) {blocks.push(a);continue;}
    const queues=await db.collection<QueueEntryRecord>('queue_entries').find({facilityId,visitId:v._id},opts).limit(101).toArray();
    if(queues.length>1){
      // Do not release patient time without the exact historical chain and final clinical completion.
      if(queues.length>100||!['CLINICALLY_COMPLETED','CLOSED'].includes(v.status)){blocks.push(a);continue;}
      const proofs=await readJourneyQueueHistoryProofs(db,facilityId,v.serviceDate,queues,[v],now,session);
      const proof=proofs[0];
      const first=[...queues].sort((x,y)=>ms(x.checkedInAt)-ms(y.checkedInAt)||x.ticketNumber-y.ticketNumber)[0];
      if(proofs.length!==1||!proof||proof.blockers.length||!proof.latestQueueId||!first||ms(first.checkedInAt)!==ms(a.checkedInAt))blocks.push(a);
      continue;
    }
    const q=queues[0];
    const sameBinding=queues.length===1&&!!q&&same(q.patientId,patientId)&&same(q.doctorId,a.practitionerId)&&
      same(q.roomId,v.assignment.roomId)&&q.serviceDate===v.serviceDate&&ms(q.checkedInAt)===ms(a.checkedInAt);
    if(!q||!releasedForFuture({appointmentStatus:a.status,visitStatus:v.status,queueStatus:q.status,
      sameBinding,queueActive:q.active,queueServing:q.serving,checkedInAt:ms(a.checkedInAt),inServiceAt:ms(q.inServiceAt),
      signedAt:ms(v.clinicallyCompletedAt),completedAt:ms(q.completedAt)},+now))blocks.push(a);
  }
  return blocks;
}
export async function assertPatientAppointmentAvailable(db:mongo.Db,facilityId:Types.ObjectId,patientId:Types.ObjectId,
  from:Date,to:Date,now:Date,session?:ClientSession,excludeId?:Types.ObjectId):Promise<void>{
  // Only future bookings are eligible for this rule; never rewrite the historic booking timeline.
  if(+from<+now)throw new CatalogError('SLOT_NOT_BOOKABLE','Chỉ kiểm tra lịch đặt mới trong tương lai');
  const conflict=(await readPatientAppointmentBlocks(db,facilityId,patientId,from,to,now,session,excludeId))[0];
  if(conflict){const code=typeof conflict.appointmentCode==='string'?conflict.appointmentCode:'(không có mã)';
    const fmt=(v:Date)=>v.toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',hour12:false});
    throw new CatalogError('PATIENT_APPOINTMENT_CONFLICT',`Bệnh nhân đã có lịch khám trùng thời gian: ${code} · ${fmt(conflict.startAt)} – ${fmt(conflict.endAt)} (giờ VN) · ${conflict.status}`);}
}
export async function readPatientAvailabilityEvidence(db:mongo.Db,facilityId:Types.ObjectId,visit:Visit,day:string,now:Date,session:ClientSession):Promise<PatientAvailabilityEvidence>{
  const begin=new Date(`${day}T00:00:00+07:00`),end=new Date(+begin+86400000);
  if(!same(visit.facilityId,facilityId)||visit.serviceDate!==day||!(visit.patientId instanceof Types.ObjectId)||
    +now<+begin||+now>=+end)throw new CatalogError('VISIT_DATA_INCONSISTENT','Patient Availability không khớp lượt khám/ngày');
  const blocks=await readPatientAppointmentBlocks(db,facilityId,visit.patientId,begin,end,now,session);
  return {schemaVersion:'shms.ai.patient-availability.v1',facilityId:facilityId.toHexString(),visitId:visit._id.toHexString(),
    patientId:visit.patientId.toHexString(),serviceDate:day,capturedAt:now.toISOString(),complete:true,
    busyIntervals:minuteBusyIntervals(blocks.map(a=>({start:+a.startAt,end:+a.endAt})),+begin)};
}
