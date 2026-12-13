import { enqueueVisitInSession } from './queue-transaction.js';
import {scopeDoctorFilter} from '../../../../application/usecases/front-desk-scope.js';
import { readLocalVisitCompletion } from './visit-completion-readiness.read.js';
import {VisitClosureRepository} from './visit-closure.repository.js';
import {VisitCancellationRepository} from './visit-cancellation.repository.js';
import type {CancellationCommand} from '../../../../domain/reception/visit-cancellation.policy.js';
import { createHash, randomUUID } from 'node:crypto';
import { Types, mongo, type Connection, type ClientSession } from 'mongoose';
import type { CatalogActor } from '../../../../application/ports/catalog-authorization.port.js';
import type { BookingPatient } from '../../../../application/ports/appointment.repository.js';
import type { PractitionerView } from '../../../../application/ports/doctor-schedule.repository.js';
import type { ReceptionRepository, CheckInCommand, CheckInSummary, CheckInResult, VisitView, VisitQuery } from '../../../../application/ports/reception.repository.js';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
import { isAppointmentDay } from '../../../../domain/reception/visit.js';
import { CAPACITY_STATUSES, serviceFitsSlot } from '../../../../domain/scheduling/appointment.js';
import { localDate } from '../../../../domain/scheduling/doctor-schedule.js';
import { planAppointmentSlots } from '../../../../domain/scheduling/appointment-slot.js';
import type { AppointmentRecord } from '../models/appointment.model.js';
import type { AppointmentSlotRecord } from '../models/appointment-slot.model.js';
import type { DoctorScheduleRecord } from '../models/doctor-schedule.model.js';
import type { ServiceCatalogRecord } from '../models/service-catalog.model.js';
import { VisitModel, type VisitRecord } from '../models/visit.model.js';
import { snapshotValid } from './mongo-appointment-slot.repository.js';
import { scheduleView } from './mongo-doctor-schedule.repository.js';
type StoredVisit=VisitRecord & {_id:Types.ObjectId};
type StoredAppointment=AppointmentRecord & {_id:Types.ObjectId};
interface Receipt {
  _id:Types.ObjectId;facilityId:Types.ObjectId;actorAccountId:Types.ObjectId;
  appointmentId:Types.ObjectId;visitId:Types.ObjectId;idempotencyKey:string;
  requestHash:string;summary:CheckInSummary;createdAt:Date;
}
function requestHash(c:CheckInCommand){
  return createHash('sha256').update(JSON.stringify(['shms:appointment-check-in:v1',c.appointmentId,c.expectedVersion])).digest('hex');
}
export function visitView(r:StoredVisit):VisitView {
  return {id:r._id.toHexString(),facilityId:r.facilityId.toHexString(),visitCode:r.visitCode,patientId:r.patientId.toHexString(),
    appointmentId:r.appointmentId?.toHexString()??null,serviceId:r.serviceId.toHexString(),mode:r.mode,
    reception:{checkedInAt:r.reception.checkedInAt.toISOString(),checkedInBy:r.reception.checkedInBy.toHexString(),source:r.reception.source},
    assignment:{doctorId:r.assignment.doctorId.toHexString(),specialtyId:r.assignment.specialtyId.toHexString(),departmentId:r.assignment.departmentId.toHexString(),roomId:r.assignment.roomId?.toHexString()??null},
    patientSnapshot:{patientCode:r.patientSnapshot.patientCode,fullName:r.patientSnapshot.fullName,version:Number(r.patientSnapshot.version)},
    serviceSnapshot:{serviceCode:r.serviceSnapshot.serviceCode,name:r.serviceSnapshot.name,durationMinutes:r.serviceSnapshot.durationMinutes,version:Number(r.serviceSnapshot.version)},
    timeZone:r.timeZone,serviceDate:r.serviceDate,status:r.status,version:Number(r.version),
    clinicallyCompletedAt:r.clinicallyCompletedAt?.toISOString()??null,closedAt:r.closedAt?.toISOString()??null,
    cancelledAt:r.cancelledAt?.toISOString()??null,cancelReason:r.cancelReason??null,createdAt:r.createdAt.toISOString(),updatedAt:r.updatedAt.toISOString()};
}
export class MongoReceptionRepository implements ReceptionRepository {
  constructor(private readonly connection:Connection,private readonly clock:()=>Date=()=>new Date()){}
  private db(){
    const db=this.connection.db;
    if(!db||db.databaseName!=='shms_access')throw new CatalogError('CATALOG_STORAGE_NOT_READY','Storage S2 chưa sẵn sàng');
    return db;
  }
  private async receipt(actor:CatalogActor,c:CheckInCommand,session?:ClientSession):Promise<CheckInResult|null>{
    const row=await this.db().collection<Receipt>('appointment_checkin_requests').findOne({facilityId:new Types.ObjectId(actor.facilityId),actorAccountId:new Types.ObjectId(actor.accountId),idempotencyKey:c.idempotencyKey},{...(session?{session}:{}),maxTimeMS:2000});
    if(!row)return null;
    if(row.requestHash!==requestHash(c))throw new CatalogError('IDEMPOTENCY_CONFLICT','Key đã dùng cho yêu cầu check-in khác');
    return {summary:row.summary,replayed:true};
  }
  replay(actor:CatalogActor,c:CheckInCommand){return this.receipt(actor,c);}
  closeVisit(actor:CatalogActor,visitId:string,command:{operationId:string;expectedVersion:number},correlationId:string){return new VisitClosureRepository(this.connection,this.clock).close(actor,visitId,command,correlationId);}
  cancelVisit(actor:CatalogActor,visitId:string,command:CancellationCommand,correlationId:string){return new VisitCancellationRepository(this.connection,this.clock).cancel(actor,visitId,command,correlationId);}
  async completionReadiness(actor:CatalogActor,visitId:string,includeSourceProof=false){
    return this.connection.transaction(session=>readLocalVisitCompletion(this.db(),session,actor,visitId,this.clock(),includeSourceProof),{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000});
  }
  async displayReferences(actor:CatalogActor,ids:string[]){
    const doctor=scopeDoctorFilter(actor);
    const rows=await this.db().collection<StoredVisit>('visits').find({facilityId:new Types.ObjectId(actor.facilityId),_id:{$in:ids.map(x=>new Types.ObjectId(x))},...(doctor?{'assignment.doctorId':new Types.ObjectId(doctor)}:{})},{maxTimeMS:3000}).toArray();
    return rows.map(visitView);
  }
  async findById(facilityId:string,id:string){
    const row=await this.db().collection<StoredVisit>('visits').findOne({_id:new Types.ObjectId(id),facilityId:new Types.ObjectId(facilityId)},{maxTimeMS:2000});
    return row?visitView(row):null;
  }
  async findByAppointment(facilityId:string,appointmentId:string){
    const row=await this.db().collection<StoredVisit>('visits').findOne({facilityId:new Types.ObjectId(facilityId),appointmentId:new Types.ObjectId(appointmentId)},{maxTimeMS:2000});
    return row?visitView(row):null;
  }
  async list(facilityId:string,q:VisitQuery){
    const filter:mongo.Filter<StoredVisit>={facilityId:new Types.ObjectId(facilityId),'reception.checkedInAt':{$gte:q.fromAt,$lt:q.toAt}};
    if(q.patientId)filter.patientId=new Types.ObjectId(q.patientId);
    if(q.doctorId)filter['assignment.doctorId']=new Types.ObjectId(q.doctorId);
    if(q.roomId)filter['assignment.roomId']=new Types.ObjectId(q.roomId);
    if(q.status)filter.status=q.status;
    const rows=await this.db().collection<StoredVisit>('visits').find(filter,{maxTimeMS:2000}).sort({'reception.checkedInAt':-1,_id:-1}).skip((q.page-1)*q.limit).limit(q.limit+1).toArray();
    return {items:rows.slice(0,q.limit).map(visitView),page:q.page,limit:q.limit,hasMore:rows.length>q.limit};
  }
  async checkIn(actor:CatalogActor,c:CheckInCommand,patient:BookingPatient,doctor:PractitionerView,correlationId:string):Promise<CheckInResult>{
    const db=this.db(),facilityId=new Types.ObjectId(actor.facilityId),actorAccountId=new Types.ObjectId(actor.accountId);
    try{
      return await this.connection.transaction(async session=>{
        // Cùng guard với đặt/hủy/đổi lịch và cập nhật danh mục. Không gọi S1 trong transaction retry.
        const guard=await db.collection('catalog_write_guards').updateOne({_id:facilityId},{$set:{changeToken:randomUUID(),updatedAt:this.clock()}},{session});
        if(guard.matchedCount!==1)throw new CatalogError('CATALOG_STORAGE_NOT_READY','Chạy db:indexes S2.9 để chuẩn bị guard');
        const facility=await db.collection('facilities').findOne({_id:facilityId,status:'ACTIVE'},{session});
        if(!facility||typeof facility.timezone!=='string'||!facility.timezone)throw new CatalogError('FACILITY_NOT_AVAILABLE','Cơ sở chưa hoạt động');
        const replay=await this.receipt(actor,c,session);if(replay)return replay;
        const a=await db.collection<StoredAppointment>('appointments').findOne({_id:new Types.ObjectId(c.appointmentId),facilityId},{session});
        if(!a)throw new CatalogError('APPOINTMENT_NOT_FOUND','Không tìm thấy lịch hẹn trong cơ sở');
        const existing=await db.collection<StoredVisit>('visits').findOne({facilityId,appointmentId:a._id},{session});
        if(a.status==='CHECKED_IN'){
          if(!existing||!existing.patientId.equals(a.patientId)||!(a.checkedInAt instanceof Date)||+existing.reception.checkedInAt!==+a.checkedInAt)throw new CatalogError('VISIT_DATA_INCONSISTENT','Lịch check-in và lượt khám không nhất quán; cần đối soát');
          throw new CatalogError('APPOINTMENT_ALREADY_CHECKED_IN','Lịch đã tiếp nhận; dùng GET lượt khám theo appointmentId');
        }
        if(existing)throw new CatalogError('VISIT_DATA_INCONSISTENT','Lịch chưa check-in nhưng đã có lượt khám; không tự ghi đè');
        if(a.version!==c.expectedVersion)throw new CatalogError('VERSION_CONFLICT','Lịch hẹn đã thay đổi; tải lại');
        if(!Number.isSafeInteger(a.version)||a.version<0||a.version>=2147483647)throw new CatalogError('VERSION_LIMIT_REACHED','Version lịch hẹn không hợp lệ');
        if(a.status!=='CONFIRMED')throw new CatalogError('INVALID_APPOINTMENT_STATE','Chỉ tiếp nhận lịch CONFIRMED');
        if(a.checkedInAt||a.cancelledAt||a.cancelledBy||a.cancelReason||a.rescheduledToId||a.rescheduledAt||a.rescheduledBy||a.rescheduleReason)throw new CatalogError('APPOINTMENT_DATA_INCONSISTENT','Lịch xác nhận mang thông tin kết thúc/tiếp nhận trước');
        if(a.mode!=='IN_PERSON')throw new CatalogError('CHECKIN_MODE_UNSUPPORTED','S2.9 chỉ tiếp nhận khám trực tiếp');
        const now=this.clock();
        if(!(a.startAt instanceof Date)||!(a.endAt instanceof Date)||!(a.startAt<a.endAt)||a.timeZone!==facility.timezone)throw new CatalogError('APPOINTMENT_DATA_INCONSISTENT','Giờ hoặc múi giờ lịch hẹn không hợp lệ');
        if(!isAppointmentDay(a.startAt,now,facility.timezone))throw new CatalogError('CHECKIN_DATE_MISMATCH','Chỉ check-in trong đúng ngày hẹn theo múi giờ cơ sở');
        if(patient.patientId!==a.patientId.toHexString())throw new CatalogError('PATIENT_NOT_ELIGIBLE','Hồ sơ S1 không khớp lịch hẹn');
        const slot=await db.collection<AppointmentSlotRecord & {_id:Types.ObjectId}>('appointment_slots').findOne({_id:a.slotId,facilityId},{session});
        if(!slot)throw new CatalogError('SLOT_NOT_FOUND','Không tìm thấy slot của lịch hẹn');
        try{snapshotValid(slot);}catch{throw new CatalogError('SLOT_DATA_INCONSISTENT','Dữ liệu slot không hợp lệ');}
        // FULL hợp lệ: lịch này đã giữ chỗ trước khi người bệnh đến, không giữ thêm chỗ.
        if(!['OPEN','FULL'].includes(slot.status))throw new CatalogError('SLOT_NOT_BOOKABLE','Slot đang bị khóa hoặc đã đóng; cần xử lý lịch trước');
        if(slot.reservedCount<1||+a.startAt!==+slot.startAt||+a.endAt!==+slot.endAt||!a.practitionerId.equals(slot.practitionerId)||!a.specialtyId.equals(slot.specialtyId)||slot.mode!==a.mode||!(slot.roomId instanceof Types.ObjectId))throw new CatalogError('SLOT_DATA_INCONSISTENT','Lịch hẹn không khớp slot đang giữ chỗ');
        const live=await db.collection('appointments').find({facilityId,slotId:slot._id,status:{$in:[...CAPACITY_STATUSES]}},{session,projection:{_id:1},maxTimeMS:2000}).limit(slot.capacity+1).toArray();
        if(live.length!==slot.reservedCount)throw new CatalogError('SLOT_DATA_INCONSISTENT','Bộ đếm slot không khớp số lịch đang giữ chỗ');
        const schedule=await db.collection<DoctorScheduleRecord & {_id:Types.ObjectId}>('doctor_schedules').findOne({_id:slot.scheduleId,facilityId},{session});
        if(!schedule||schedule.status!=='PUBLISHED'||schedule.version!==slot.scheduleVersion||schedule.timeZone!==facility.timezone||!schedule.practitionerId.equals(slot.practitionerId)||!schedule.specialtyId.equals(slot.specialtyId)||(schedule.roomId?.toHexString()??null)!==slot.roomId.toHexString()||schedule.capacityPerSlot!==slot.capacity)throw new CatalogError('SLOT_DATA_INCONSISTENT','Slot không khớp lịch bác sĩ đã công bố');
        const day=localDate(a.startAt,facility.timezone);
        try{
          // Chỉ xác minh slot thuộc lịch nguồn, không loại slot đã bắt đầu như khi đặt mới.
          const plan=planAppointmentSlots(scheduleView(schedule),facility.timezone,{fromDate:day,toDate:day},new Date(slot.startAt.getTime()-1));
          if(!plan.slots.some(p=>+p.startAt===+slot.startAt&&+p.endAt===+slot.endAt&&p.mode===slot.mode&&p.roomId===slot.roomId!.toHexString()))throw new Error('Slot outside schedule');
        }catch{throw new CatalogError('SLOT_DATA_INCONSISTENT','Slot nằm ngoài lịch công bố hoặc trùng khoảng nghỉ');}
        const specialty=await db.collection('specialties').findOne({_id:a.specialtyId,facilityId,status:'ACTIVE'},{session});
        if(!specialty||!(specialty.departmentId instanceof Types.ObjectId)||!await db.collection('departments').findOne({_id:specialty.departmentId,facilityId,status:'ACTIVE'},{session}))throw new CatalogError('INVALID_REFERENCE','Khoa/chuyên khoa chưa hoạt động');
        const departmentId=specialty.departmentId;
        if(doctor.practitionerId!==a.practitionerId.toHexString()||!doctor.specialtyIds.includes(a.specialtyId.toHexString())||(doctor.departmentId!==null&&doctor.departmentId!==departmentId.toHexString()))throw new CatalogError('INVALID_REFERENCE','Bác sĩ không còn phù hợp khoa/chuyên khoa');
        const room=await db.collection('rooms').findOne({_id:slot.roomId,facilityId,status:'ACTIVE',roomType:'CONSULTATION'},{session});
        if(!room||(room.departmentId!=null&&(!(room.departmentId instanceof Types.ObjectId)||!room.departmentId.equals(departmentId))))throw new CatalogError('INVALID_REFERENCE','Phòng không hoạt động hoặc khác khoa');
        const service=await db.collection<ServiceCatalogRecord & {_id:Types.ObjectId}>('service_catalogs').findOne({_id:a.serviceId,facilityId,status:'ACTIVE'},{session});
        if(!service||!(service.departmentId instanceof Types.ObjectId)||!service.departmentId.equals(departmentId)||!(service.specialtyId instanceof Types.ObjectId)||!service.specialtyId.equals(a.specialtyId)||!serviceFitsSlot(service,slot))throw new CatalogError('SERVICE_NOT_BOOKABLE','Dịch vụ không còn phù hợp với lịch khám');
        const visitId=new Types.ObjectId(),receiptId=new Types.ObjectId();
        const visit=new VisitModel({_id:visitId,facilityId,visitCode:`VIS-${visitId.toHexString().toUpperCase()}`,patientId:a.patientId,appointmentId:a._id,serviceId:a.serviceId,mode:'IN_PERSON',
          reception:{checkedInAt:now,checkedInBy:new Types.ObjectId(actor.staffId),source:'APPOINTMENT'},
          assignment:{doctorId:a.practitionerId,specialtyId:a.specialtyId,departmentId,roomId:slot.roomId},
          patientSnapshot:{patientCode:patient.patientCode,fullName:patient.fullName,version:patient.patientVersion},
          serviceSnapshot:{serviceCode:service.serviceCode,name:service.name,durationMinutes:service.durationMinutes,version:service.version},
          timeZone:facility.timezone,serviceDate:day,status:'CHECKED_IN',version:0,createdAt:now,updatedAt:now,
          clinicallyCompletedAt:null,closedAt:null,cancelledAt:null,cancelReason:null});
        await visit.validate();
        const updated=await db.collection<StoredAppointment>('appointments').updateOne({_id:a._id,facilityId,status:'CONFIRMED',version:c.expectedVersion,checkedInAt:null},{$set:{status:'CHECKED_IN',checkedInAt:now,updatedAt:now},$inc:{version:1}},{session});
        if(updated.modifiedCount!==1)throw new CatalogError('VERSION_CONFLICT','Lịch đã thay đổi khi tiếp nhận');
        await db.collection<StoredVisit>('visits').insertOne(visit.toObject() as StoredVisit,{session});
        const queued = await enqueueVisitInSession(db,session,actor,visit.toObject() as StoredVisit,now,correlationId);
        const summary:CheckInSummary={patientProfileChanged:patient.patientVersion!==a.patientSnapshot.version||patient.fullName!==a.patientSnapshot.fullName||patient.patientCode!==a.patientSnapshot.patientCode,patientFullNameAtCheckIn:patient.fullName,checkInId:receiptId.toHexString(),appointmentId:a._id.toHexString(),appointmentCode:a.appointmentCode,appointmentStatusAtCheckIn:'CHECKED_IN',appointmentVersionAfter:a.version+1,
          visitId:visitId.toHexString(),visitCode:visit.visitCode,visitStatusAtCheckIn:'WAITING',visitVersionAtCheckIn:queued.visitVersionAfter,
          queue:{entryId:queued.entry._id.toHexString(),queueId:queued.entry.queueId,ticketNumber:queued.entry.ticketNumber,displayCode:queued.entry.displayCode,statusAtCheckIn:'WAITING'},patientId:a.patientId.toHexString(),checkedInAt:now.toISOString(),serviceDate:day,timeZone:facility.timezone,
          assignment:{doctorId:a.practitionerId.toHexString(),specialtyId:a.specialtyId.toHexString(),departmentId:departmentId.toHexString(),roomId:slot.roomId.toHexString()}};
        await db.collection<Receipt>('appointment_checkin_requests').insertOne({_id:receiptId,facilityId,actorAccountId,appointmentId:a._id,visitId,idempotencyKey:c.idempotencyKey,requestHash:requestHash(c),summary,createdAt:now},{session});
        await this.audit(db,session,actor,'APPOINTMENT_CHECKED_IN','APPOINTMENTS',a._id,correlationId,now,{visitId:visitId.toHexString(),beforeVersion:a.version,afterVersion:a.version+1,slotId:a.slotId.toHexString(),slotReservedCount:slot.reservedCount});
        await this.audit(db,session,actor,'VISIT_CREATED','VISITS',visitId,correlationId,now,{appointmentId:a._id.toHexString(),afterVersion:0,patientVersionObserved:patient.patientVersion,doctorVersionObserved:doctor.staffVersion,assignment:summary.assignment});
        return {summary,replayed:false};
      },{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000});
    }catch(e:unknown){
      if(e instanceof mongo.MongoServerError&&e.code===11000){
        if(e.keyPattern?.facilityId===1&&e.keyPattern?.actorAccountId===1&&e.keyPattern?.idempotencyKey===1){const replay=await this.receipt(actor,c);if(replay)return replay;}
        if(e.keyPattern?.facilityId===1&&e.keyPattern?.appointmentId===1)throw new CatalogError('VISIT_DATA_INCONSISTENT','Lịch đã có lượt khám; tải lại và đối soát, không tạo bản thứ hai');
      }
      throw e;
    }
  }
  private async audit(db:mongo.Db,session:ClientSession,actor:CatalogActor,action:string,targetType:string,targetId:Types.ObjectId,correlationId:string,at:Date,metadata:object){
    await db.collection('audit_events').insertOne({_id:new Types.ObjectId(),facilityId:new Types.ObjectId(actor.facilityId),actorId:new Types.ObjectId(actor.accountId),actorRoleSnapshot:'STAFF',action,targetType,targetId:targetId.toHexString(),outcome:'SUCCESS',reason:null,correlationId,occurredAt:at,createdAt:at,metadata:{staffId:actor.staffId,...metadata}},{session});
  }
}
