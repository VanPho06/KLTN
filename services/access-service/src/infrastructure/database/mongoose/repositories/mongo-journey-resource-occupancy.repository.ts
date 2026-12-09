/** D3.4e - S2-only, bounded, read-only, single MongoDB snapshot transaction. */
import { Types, type Connection } from 'mongoose';
import type { JourneyResourceOccupancyRepository } from '../../../../application/ports/journey-resource-occupancy.repository.js';
import type { OccupancySchedule } from '../../../../domain/journey/journey-resource-occupancy.policy.js';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
import type { AppointmentRecord } from '../models/appointment.model.js';
import type { AppointmentSlotRecord } from '../models/appointment-slot.model.js';
import type { VisitRecord } from '../models/visit.model.js';
import type { DoctorScheduleRecord } from '../models/doctor-schedule.model.js';
import { readJourneyQueueDay, s2JourneyDatabase } from './journey-s2-read.shared.js';
import { readPatientAvailabilityEvidence } from './patient-appointment-availability.js';
import { readJourneyQueueHistoryProofs } from './journey-queue-lifecycle.read.js';

const hex=(v:Types.ObjectId)=>v.toHexString();
const ID=/^[0-9a-f]{24}$/;
function capped<T>(rows:T[],max:number,label:string):T[]{
  if(rows.length>max)throw new CatalogError('CATALOG_STORAGE_NOT_READY',`Occupancy vượt giới hạn ${label}`);
  return rows;
}
export class MongoJourneyResourceOccupancyRepository implements JourneyResourceOccupancyRepository{
  constructor(private readonly connection:Connection){}
  async readDay(facilityId:string,serviceDate:string,schedules:readonly (OccupancySchedule & {roomVersion:number})[],patientScope?:{visitId:string;now:string}){
    const db=s2JourneyDatabase(this.connection);
    if(!ID.test(facilityId)||!/^\d{4}-\d\d-\d\d$/.test(serviceDate)||schedules.length>300)
      throw new CatalogError('INVALID_QUERY','Phạm vi Occupancy không hợp lệ');
    const fid=new Types.ObjectId(facilityId);
    const begin=new Date(`${serviceDate}T00:00:00+07:00`);
    const finish=new Date(begin.getTime()+86400000);
    const session=await this.connection.startSession();
    try{
      const result=await session.withTransaction(async()=>{
        // Reject a stale D2 snapshot: schedules/rooms are checked in the same S2 read transaction.
        const scheduleIds=schedules.map(s=>new Types.ObjectId(s.scheduleId));
        const storedSchedules=await db.collection<DoctorScheduleRecord & {_id:Types.ObjectId}>('doctor_schedules')
          .find({facilityId:fid,_id:{$in:scheduleIds}},{session}).limit(301).toArray();
        if(storedSchedules.length!==schedules.length)throw new CatalogError('VERSION_CONFLICT','Lịch đã thay đổi; đọc lại Snapshot');
        const bySchedule=new Map(storedSchedules.map(x=>[hex(x._id),x]));
        const roomIds=[...new Set(schedules.map(s=>s.roomId))].map(id=>new Types.ObjectId(id));
        const rooms=await db.collection('rooms').find({facilityId:fid,_id:{$in:roomIds}},
          {session,projection:{_id:1,status:1,version:1}}).toArray();
        const roomById=new Map(rooms.map(r=>[hex(r._id),r]));
        for(const s of schedules){
          const row=bySchedule.get(s.scheduleId),room=roomById.get(s.roomId);
          if(!row||row.status!=='PUBLISHED'||row.version!==s.scheduleVersion||
             hex(row.practitionerId)!==s.doctorId||hex(row.specialtyId)!==s.specialtyId||
             !row.roomId||hex(row.roomId)!==s.roomId||
             !room||room.status!=='ACTIVE'||room.version!==s.roomVersion)
            throw new CatalogError('VERSION_CONFLICT','Candidate bác sĩ/phòng/lịch đã thay đổi; đọc lại Snapshot');
        }
        const slots=capped(await db.collection<AppointmentSlotRecord & {_id:Types.ObjectId}>('appointment_slots')
          .find({facilityId:fid,mode:'IN_PERSON',startAt:{$lt:finish},endAt:{$gt:begin}},{session})
          .sort({_id:1}).limit(3001).toArray(),3000,'Slot');
        const queues=await readJourneyQueueDay(db,session,fid,serviceDate,1500,'id');
        const visits=capped(await db.collection<VisitRecord & {_id:Types.ObjectId}>('visits')
          .find({facilityId:fid,serviceDate},{session}).sort({_id:1}).limit(1501).toArray(),1500,'Visit');
        const appointments=capped(await db.collection<AppointmentRecord & {_id:Types.ObjectId}>('appointments')
          .find({facilityId:fid,mode:'IN_PERSON',status:{$in:['CONFIRMED','CHECKED_IN']},
            startAt:{$lt:finish},endAt:{$gt:begin}},{session})
          .sort({_id:1}).limit(2501).toArray(),2500,'Appointment');
        const queueHistories=await readJourneyQueueHistoryProofs(db,fid,serviceDate,queues,visits,patientScope?new Date(patientScope.now):new Date(),session);
        const primary=patientScope?visits.find(v=>hex(v._id)===patientScope.visitId):undefined;
        if(patientScope&&!primary)throw new CatalogError('VISIT_NOT_FOUND','Không tìm thấy lượt khám cho Patient Availability');
        const patientAvailability=patientScope&&primary?await readPatientAvailabilityEvidence(db,fid,primary,serviceDate,new Date(patientScope.now),session):undefined;
        return {
          ...(patientAvailability?{patientAvailability}:{}),
          queueHistories,
          slots:slots.map(s=>({id:hex(s._id),scheduleId:hex(s.scheduleId),scheduleVersion:s.scheduleVersion,
            specialtyId:hex(s.specialtyId),doctorId:hex(s.practitionerId),roomId:s.roomId?hex(s.roomId):null,
            status:s.status,capacity:s.capacity,reservedCount:s.reservedCount,version:s.version,
            startAt:s.startAt.toISOString(),endAt:s.endAt.toISOString()})),
          queues:queues.map(q=>({id:hex(q._id),visitId:hex(q.visitId),doctorId:hex(q.doctorId),
            roomId:hex(q.roomId),status:q.status,active:q.active,
            inServiceAt:q.inServiceAt?.toISOString()??null,completedAt:q.completedAt?.toISOString()??null})),
          visits:visits.map(v=>({id:hex(v._id),appointmentId:v.appointmentId?hex(v.appointmentId):null,
            status:v.status})),
          appointments:appointments.map(a=>({id:hex(a._id),slotId:hex(a.slotId),
            doctorId:hex(a.practitionerId),status:a.status,startAt:a.startAt.toISOString(),endAt:a.endAt.toISOString()})),
        };
      },{readPreference:'primary',readConcern:{level:'snapshot'}});
      if(!result)throw new CatalogError('CATALOG_STORAGE_NOT_READY','Không lấy được snapshot Occupancy');
      return result;
    }finally{await session.endSession();}
  }
}
