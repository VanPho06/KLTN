/**
 * D3.4a – S2-owned Mongo read adapter, one snapshot transaction.
 * Does not access shms_identity_patient or Clinical DB, and performs no writes.
 */
import { Types, type Connection, type ClientSession } from 'mongoose';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
import type {
  JourneyFacilityDayRepository, JourneyFacilityDayState,
} from '../../../../application/ports/journey-facility-day.repository.js';
import type { VisitRecord } from '../models/visit.model.js';
import type { AppointmentRecord } from '../models/appointment.model.js';
import type { AppointmentSlotRecord } from '../models/appointment-slot.model.js';
import { journeyHex as hex, requiredJourneyObjectId as requiredObjectId, s2JourneyDatabase,
  readJourneyQueueDay, projectJourneyQueue, type StoredJourneyCore } from './journey-s2-read.shared.js';

const LIMITS = {requests:200,visits:1500,queues:1500,appointments:2500,slots:2500};
function capped<T>(rows:T[], max:number,what:string):T[] {
  if(rows.length>max)throw new CatalogError('CATALOG_STORAGE_NOT_READY',`D3.4a vượt giới hạn ${what} – từ chối snapshot không đầy đủ`);
  return rows;
}
/** Session must be passed into each sequential query; never Promise.all on same Mongo session. */
export class MongoJourneyFacilityDayRepository implements JourneyFacilityDayRepository {
  constructor(private readonly connection:Connection) {}
  async readFacilityDay(facilityId:string,serviceDate:string):Promise<JourneyFacilityDayState> {
    const db=s2JourneyDatabase(this.connection);
    if(!/^[a-f0-9]{24}$/.test(facilityId) || !/^\d{4}-\d{2}-\d{2}$/.test(serviceDate))
      throw new CatalogError('INVALID_QUERY','Facility/date không hợp lệ');
    const facilityObjectId=new Types.ObjectId(facilityId);
    const start=new Date(`${serviceDate}T00:00:00+07:00`);
    const end=new Date(start.getTime()+86_400_000);
    const session:ClientSession=await this.connection.startSession();
    try {
      const result=await session.withTransaction(async ():Promise<JourneyFacilityDayState>=>{
        const facility=await db.collection('facilities').findOne({_id:facilityObjectId},{session});
        if(!facility)throw new CatalogError('FACILITY_NOT_AVAILABLE','Không tìm thấy cơ sở S2');
        const requests=capped(await db.collection<StoredJourneyCore>('patient_journey_requests')
          .find({facilityId:facilityObjectId,serviceDate},{session})
          .sort({_id:1}).limit(LIMITS.requests+1).toArray(),LIMITS.requests,'Journey Request');
        const visits=capped(await db.collection<VisitRecord>('visits')
          .find({facilityId:facilityObjectId,serviceDate},{session})
          .sort({_id:1}).limit(LIMITS.visits+1).toArray(),LIMITS.visits,'Visit');
        const queues=await readJourneyQueueDay(db, session, facilityObjectId, serviceDate, LIMITS.queues, 'id');
        // Appointments overlap the Vietnam local day, including cross-midnight reservations.
        const appointments=capped(await db.collection<AppointmentRecord>('appointments')
          .find({facilityId:facilityObjectId,mode:'IN_PERSON',status:{$in:['CONFIRMED','CHECKED_IN']},
            startAt:{$lt:end},endAt:{$gt:start}},{session})
          .sort({_id:1}).limit(LIMITS.appointments+1).toArray(),LIMITS.appointments,'Appointment');
        const slotIds=[...new Set(appointments.map(a=>hex(a.slotId)))].map(id=>new Types.ObjectId(id));
        const slots=capped(await db.collection<AppointmentSlotRecord>('appointment_slots')
          .find({facilityId:facilityObjectId,_id:{$in:slotIds}},{session})
          .sort({_id:1}).limit(LIMITS.slots+1).toArray(),LIMITS.slots,'Appointment Slot');
        return {
          facilityId,serviceDate,facilityStatus:String(facility.status??''),timeZone:String(facility.timezone??''),
          requests:requests.map(r=>({id:hex(r._id),visitId:hex(requiredObjectId(r.visitId,'request.visitId')),
            serviceDate:r.serviceDate,status:r.status,
            primarySpecialtyId:hex(requiredObjectId(r.primarySpecialtyId,'request.primarySpecialtyId')),
            requestedSpecialtyIds:r.requestedSpecialtyIds.map(s=>hex(requiredObjectId(s,'request.requestedSpecialtyIds'))),
            version:r.version})),
          visits:visits.map(v=>({id:hex(v._id),serviceDate:v.serviceDate,status:v.status,mode:v.mode,
            specialtyId:hex(v.assignment.specialtyId),doctorId:hex(v.assignment.doctorId),
            roomId:v.assignment.roomId?hex(v.assignment.roomId):null,version:v.version})),
          queues:queues.map(q=>{
            const row = projectJourneyQueue(q);
            return { id:row.id, visitId:row.visitId, status:row.status, active:row.active,
              doctorId:row.doctorId, roomId:row.roomId, version:row.version, inServiceAt:row.inServiceAt };
          }),
          appointments:appointments.map(a=>({id:hex(a._id),slotId:hex(a.slotId),status:a.status,
            doctorId:hex(a.practitionerId),startAt:a.startAt.toISOString(),endAt:a.endAt.toISOString(),
            version:a.version})),
          slots:slots.map(s=>({id:hex(s._id),doctorId:hex(s.practitionerId),
            roomId:s.roomId?hex(s.roomId):null,mode:s.mode,
            startAt:s.startAt.toISOString(),endAt:s.endAt.toISOString(),version:s.version})),
        };
      },{readPreference:'primary',readConcern:{level:'snapshot'}});
      if(!result)throw new CatalogError('CATALOG_STORAGE_NOT_READY','Snapshot S2 không khả dụng');
      return result;
    }finally{await session.endSession();}
  }
}
