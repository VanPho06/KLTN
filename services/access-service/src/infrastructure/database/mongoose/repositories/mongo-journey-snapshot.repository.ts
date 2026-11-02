import { Types, type Connection } from 'mongoose';
import type { JourneySnapshotRepository, JourneySnapshotState } from '../../../../application/ports/journey-snapshot.repository.js';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
import type { DoctorScheduleRecord } from '../models/doctor-schedule.model.js';
import type { ServiceCatalogRecord } from '../models/service-catalog.model.js';
import type { VisitRecord } from '../models/visit.model.js';
import { journeyHex as id, requiredJourneyObjectId as requiredId, s2JourneyDatabase,
  readJourneyQueueDay, projectJourneyQueue, type StoredJourneyCore } from './journey-s2-read.shared.js';

const MAX_QUEUE = 1000;
const MAX_SCHEDULE = 300;
const MAX_SERVICE = 300;
function dayRange(date: string) {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(date))
    throw new CatalogError('VISIT_DATA_INCONSISTENT', 'Ngày khám không hợp lệ');
  const day = new Date(`${date}T00:00:00+07:00`);
  if (Number.isNaN(day.getTime()) || new Date(`${date}T00:00:00Z`).toISOString().slice(0,10)!==date)
    throw new CatalogError('VISIT_DATA_INCONSISTENT', 'Ngày khám không hợp lệ');
  return day;
}
interface StoredJourney extends StoredJourneyCore {
  patientId: Types.ObjectId; clinicalOrdersApproved: boolean; requestHash: string;
}
export class MongoJourneySnapshotRepository implements JourneySnapshotRepository {
  constructor(private readonly connection: Connection) {}
  async readS2State(facilityId: string, visitId: string): Promise<JourneySnapshotState> {
    const db = s2JourneyDatabase(this.connection);
    const F = new Types.ObjectId(facilityId), V = new Types.ObjectId(visitId);
    const session = await this.connection.startSession();
    try {
      const state = await session.withTransaction(async (): Promise<JourneySnapshotState> => {
        // MongoDB does not support parallel operations on the SAME session.
        const facility = await db.collection('facilities').findOne({ _id: F, status:'ACTIVE' }, { session });
        if (!facility || typeof facility.timezone !== 'string')
          throw new CatalogError('FACILITY_NOT_AVAILABLE', 'Cơ sở chưa hoạt động');
        const request = await db.collection<StoredJourney>('patient_journey_requests')
          .findOne({ facilityId:F, visitId:V }, { session });
        if (!request) throw new CatalogError('CATALOG_NOT_FOUND', 'Visit chưa có Journey Request');
        const visit = await db.collection<VisitRecord>('visits').findOne({ _id:V, facilityId:F }, { session });
        if (!visit) throw new CatalogError('VISIT_NOT_FOUND', 'Lượt khám không tồn tại');
        const assignment = visit.assignment;
        if (!request.patientId.equals(visit.patientId) || request.serviceDate !== visit.serviceDate ||
            !request.primarySpecialtyId.equals(assignment.specialtyId) ||
            !Array.isArray(request.requestedSpecialtyIds) || !request.requestedSpecialtyIds.some(s=>s.equals(assignment.specialtyId)))
          throw new CatalogError('VISIT_DATA_INCONSISTENT', 'Journey Request không khớp Visit');
        // This phase supports the Vietnam pilot time zone only; other zones fail closed in use case.
        const date = dayRange(request.serviceDate);
        const specialtyIds = request.requestedSpecialtyIds;
        const specialtyRows = await db.collection('specialties')
          .find({ facilityId:F, _id: { $in:specialtyIds } }, { session })
          .limit(7).toArray();
        if (specialtyRows.length!==specialtyIds.length || specialtyRows.some(s=>s.status!=='ACTIVE'))
          throw new CatalogError('INVALID_REFERENCE','Chuyên khoa không còn hoạt động');
        const queues = await readJourneyQueueDay(db, session, F, request.serviceDate, MAX_QUEUE, 'ticket');
        const schedules = await db.collection<DoctorScheduleRecord>('doctor_schedules')
          .find({facilityId:F,status:'PUBLISHED',validFrom:{$lte:date},validTo:{$gte:date},specialtyId:{$in:specialtyIds}}, {session})
          .limit(MAX_SCHEDULE+1).toArray();
        if (schedules.length>MAX_SCHEDULE)
          throw new CatalogError('CATALOG_STORAGE_NOT_READY','Quá giới hạn snapshot Schedule');
        const roomIds = [...new Set([
          ...queues.map(q=>id(q.roomId)),
          ...schedules.filter(s=>s.roomId).map(s=>id(s.roomId!)),
        ])].map(x=>new Types.ObjectId(x));
        const rooms = await db.collection('rooms').find({facilityId:F,_id:{$in:roomIds}},{session}).toArray();
        const services = await db.collection<ServiceCatalogRecord>('service_catalogs')
          .find({facilityId:F,status:'ACTIVE',serviceType:'EXAM',specialtyId:{$in:specialtyIds}},{session})
          .limit(MAX_SERVICE+1).toArray();
        if (services.length>MAX_SERVICE)
          throw new CatalogError('CATALOG_STORAGE_NOT_READY','Quá giới hạn snapshot Services');
        return {
          timeZone:facility.timezone,
          request: {
            id:id(request._id),visitId:id(request.visitId),patientId:id(request.patientId),serviceDate:request.serviceDate,
            status:request.status,primarySpecialtyId:id(request.primarySpecialtyId),
            specialtyIds:specialtyIds.map(id),clinicalOrdersApproved:request.clinicalOrdersApproved,
            requestHash:request.requestHash,version:request.version,
          },
          visit: {
            id:visitId,patientId:id(visit.patientId),serviceDate:visit.serviceDate,status:visit.status,mode:visit.mode,
            version:visit.version,checkedInAt:visit.reception.checkedInAt?.toISOString()??null,
            doctorId:id(assignment.doctorId),roomId:assignment.roomId?id(assignment.roomId):null,
            specialtyId:id(assignment.specialtyId),durationMinutes:visit.serviceSnapshot.durationMinutes,
          },
          specialties:specialtyRows.map(s=>({id:id(s._id),departmentId:id(requiredId(s.departmentId,'specialty.departmentId')),
            name:String(s.name??''),status:String(s.status),version:Number(s.version)})),
          queues:queues.map(q=>{
            const row = projectJourneyQueue(q);
            return { id:row.id, visitId:row.visitId, roomId:row.roomId, doctorId:row.doctorId,
              ticketNumber:row.ticketNumber, status:row.status, active:row.active, version:row.version };
          }),
          schedules:schedules.map(s=>({id:id(requiredId(s._id,'schedule.id')),practitionerId:id(s.practitionerId),
            specialtyId:id(s.specialtyId),roomId:s.roomId?id(s.roomId):null,status:s.status,version:s.version,timeZone:s.timeZone,
            weeklyWindows:s.weeklyWindows.map(w=>({dayOfWeek:w.dayOfWeek,startMinute:w.startMinute,endMinute:w.endMinute,mode:w.mode})),
            exceptions:s.exceptions.map(e=>({date:e.date,startMinute:e.startMinute,endMinute:e.endMinute,type:e.type})),
          })),
          rooms:rooms.map(r=>({id:id(r._id),departmentId:r.departmentId instanceof Types.ObjectId?id(r.departmentId):null,
            roomType:String(r.roomType),status:String(r.status),version:Number(r.version)})),
          services:services.map(s=>({id:id(requiredId(s._id,'service.id')),specialtyId:s.specialtyId?id(s.specialtyId):null,
            serviceType:s.serviceType,durationMinutes:s.durationMinutes,status:s.status,version:s.version})),
        };
      }, {readPreference:'primary',readConcern:{level:'snapshot'}});
      if (!state) throw new Error('JOURNEY_SNAPSHOT_EMPTY');
      return state;
    } finally {
      await session.endSession();
    }
  }
}
