import { createHash, randomUUID } from 'node:crypto';
import { Types, mongo, type Connection, type ClientSession } from 'mongoose';
import { AppointmentSlotModel, type AppointmentSlotRecord } from '../models/appointment-slot.model.js';
import type { DoctorScheduleRecord } from '../models/doctor-schedule.model.js';
import { localDate } from '../../../../domain/scheduling/doctor-schedule.js';
import { scheduleView } from './mongo-doctor-schedule.repository.js';
import type { AppointmentSlotRepository, AppointmentSlotView, AppointmentSlotQuery, GenerateSlotsCommand, GenerationResult, SlotStatusCommand, SlotPreviewAvailability } from '../../../../application/ports/appointment-slot.repository.js';
import type { CatalogActor } from '../../../../application/ports/catalog-authorization.port.js';
import type { PractitionerView } from '../../../../application/ports/doctor-schedule.repository.js';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
import { planAppointmentSlots, validateSlotCounters, type PlannedSlot } from '../../../../domain/scheduling/appointment-slot.js';
import { departmentSpecialtyIds } from './department-specialty-filter.js';
type StoredSlot=AppointmentSlotRecord & {_id:Types.ObjectId};
type StoredSchedule=DoctorScheduleRecord & {_id:Types.ObjectId};
interface Receipt {
  _id:Types.ObjectId;facilityId:Types.ObjectId;actorAccountId:Types.ObjectId;idempotencyKey:string;requestHash:string;
  scheduleId:Types.ObjectId;scheduleVersion:number;timeZone:string;fromDate:string;toDate:string;generatedAt:Date;
  createdCount:number;existingCount:number;skippedPastCount:number;totalCandidateCount:number;createdAt:Date;
}
export function snapshotValid(s:StoredSlot):void {
  try {validateSlotCounters(s.capacity,s.reservedCount,s.status);}
  catch {throw new CatalogError('SLOT_DATA_INCONSISTENT','Bộ đếm/trạng thái slot không nhất quán; cần kiểm tra dữ liệu');}
  if (!(s._id instanceof Types.ObjectId)||!(s.scheduleId instanceof Types.ObjectId)||!(s.facilityId instanceof Types.ObjectId)||!(s.practitionerId instanceof Types.ObjectId)||!(s.specialtyId instanceof Types.ObjectId)||
    !Number.isInteger(s.scheduleVersion)||s.scheduleVersion<0||!Number.isInteger(s.version)||s.version<0||!(s.startAt instanceof Date)||!(s.endAt instanceof Date)||!(s.startAt<s.endAt)||
    !['IN_PERSON','ONLINE'].includes(s.mode)||(s.mode==='IN_PERSON'&&!(s.roomId instanceof Types.ObjectId))||(s.mode==='ONLINE'&&s.roomId!==null)) {
    throw new CatalogError('SLOT_DATA_INCONSISTENT','Slot thiếu dữ liệu hoặc scheduleVersion hợp lệ; không tự sửa ghi đè');
  }
}
function view(s:StoredSlot):AppointmentSlotView {
  snapshotValid(s);
  return {id:s._id.toHexString(),facilityId:s.facilityId.toHexString(),scheduleId:s.scheduleId.toHexString(),scheduleVersion:s.scheduleVersion,
    practitionerId:s.practitionerId.toHexString(),specialtyId:s.specialtyId.toHexString(),roomId:s.roomId?.toHexString()??null,mode:s.mode,
    startAt:s.startAt.toISOString(),endAt:s.endAt.toISOString(),capacity:s.capacity,reservedCount:s.reservedCount,remainingCapacity:s.capacity-s.reservedCount,
    status:s.status,version:s.version,createdAt:s.createdAt.toISOString(),updatedAt:s.updatedAt.toISOString()};
}
function requestHash(c:GenerateSlotsCommand) {
  return createHash('sha256').update(JSON.stringify(['shms:slot-generation:v1',c.scheduleId,c.expectedScheduleVersion,c.fromDate,c.toDate])).digest('hex');
}
function replayResult(r:Receipt,c:GenerateSlotsCommand):GenerationResult {
  if (r.requestHash!==requestHash(c)) throw new CatalogError('IDEMPOTENCY_CONFLICT','Key đã dùng cho nội dung khác; tạo key mới cho yêu cầu mới');
  return {replayed:true,summary:{generationId:r._id.toHexString(),scheduleId:r.scheduleId.toHexString(),scheduleVersion:r.scheduleVersion,timeZone:r.timeZone,
    fromDate:r.fromDate,toDate:r.toDate,generatedAt:r.generatedAt.toISOString(),createdCount:r.createdCount,existingCount:r.existingCount,
    skippedPastCount:r.skippedPastCount,totalCandidateCount:r.totalCandidateCount}};
}
export class MongoAppointmentSlotRepository implements AppointmentSlotRepository {
  constructor(private readonly connection:Connection) {}
  private db() {
    const db=this.connection.db;
    if (!db||db.databaseName!=='shms_access') throw new CatalogError('CATALOG_STORAGE_NOT_READY','Storage S2 chưa sẵn sàng');
    return db;
  }
  private async receipt(db:mongo.Db,actor:CatalogActor,c:GenerateSlotsCommand,session?:ClientSession) {
    const found=await db.collection<Receipt>('slot_generation_requests').findOne({facilityId:new Types.ObjectId(actor.facilityId),actorAccountId:new Types.ObjectId(actor.accountId),idempotencyKey:c.idempotencyKey},
      {...(session?{session}:{}),maxTimeMS:2000});
    return found?replayResult(found,c):null;
  }
  replay(actor:CatalogActor,c:GenerateSlotsCommand) {return this.receipt(this.db(),actor,c);}
  async list(facilityId:string,q:AppointmentSlotQuery) {
    const startAt: mongo.FilterOperators<Date>={$gte:q.fromAt,$lt:q.toAt};
    if(q.futureOnly)startAt.$gt=new Date();
    const filter:mongo.Filter<StoredSlot>={facilityId:new Types.ObjectId(facilityId),startAt};
    for(const k of ['scheduleId','practitionerId','specialtyId'] as const)if(q[k])filter[k]=new Types.ObjectId(q[k]);
    if(q.departmentId) {
      filter.specialtyId = { $in: await departmentSpecialtyIds(this.db(), facilityId, q.departmentId, q.specialtyId) };
    }
    if(q.status)filter.status=q.status;if(q.mode)filter.mode=q.mode;
    const rows=await this.db().collection<StoredSlot>('appointment_slots').find(filter,{maxTimeMS:2000}).sort({startAt:1,_id:1}).skip((q.page-1)*q.limit).limit(q.limit+1).toArray();
    return {items:rows.slice(0,q.limit).map(view),page:q.page,limit:q.limit,hasMore:rows.length>q.limit};
  }
  async findById(facilityId:string,id:string) {
    const row=await this.db().collection<StoredSlot>('appointment_slots').findOne({_id:new Types.ObjectId(id),facilityId:new Types.ObjectId(facilityId)},{maxTimeMS:2000});
    return row?view(row):null;
  }
  private async guard(db:mongo.Db,session:ClientSession,facilityId:Types.ObjectId) {
    const guard=await db.collection('catalog_write_guards').updateOne({_id:facilityId},{$set:{changeToken:randomUUID(),updatedAt:new Date()}},{session});
    if(guard.matchedCount!==1)throw new CatalogError('CATALOG_STORAGE_NOT_READY','Chạy db:indexes để tạo guard cơ sở');
    const facility=await db.collection('facilities').findOne({_id:facilityId,status:'ACTIVE'},{session});
    if(!facility||typeof facility.timezone!=='string')throw new CatalogError('FACILITY_NOT_AVAILABLE','Cơ sở chưa hoạt động hoặc thiếu timezone');
    return facility;
  }
  private async schedule(db:mongo.Db,session:ClientSession,facilityId:Types.ObjectId,scheduleId:Types.ObjectId) {
    const s=await db.collection<StoredSchedule>('doctor_schedules').findOne({_id:scheduleId,facilityId},{session});
    if(!s)throw new CatalogError('SCHEDULE_NOT_FOUND','Không tìm thấy lịch trong cơ sở');
    return s;
  }
  private async eligible(db:mongo.Db,session:ClientSession,s:StoredSchedule,zone:string,doctor:PractitionerView|null) {
    if(s.status!=='PUBLISHED')throw new CatalogError('INVALID_SCHEDULE_STATE','Lịch nguồn phải PUBLISHED');
    if(s.timeZone!==zone)throw new CatalogError('INVALID_REFERENCE','Timezone lịch không còn khớp cơ sở');
    if(!doctor||doctor.practitionerId!==s.practitionerId.toHexString()||!doctor.specialtyIds.includes(s.specialtyId.toHexString()))throw new CatalogError('INVALID_REFERENCE','Bác sĩ/chuyên khoa chưa được IAM xác nhận');
    const specialty=await db.collection('specialties').findOne({_id:s.specialtyId,facilityId:s.facilityId,status:'ACTIVE'},{session});
    if(!specialty||!(specialty.departmentId instanceof Types.ObjectId)||!await db.collection('departments').findOne({_id:specialty.departmentId,facilityId:s.facilityId,status:'ACTIVE'},{session,projection:{_id:1}}))throw new CatalogError('INVALID_REFERENCE','Khoa/chuyên khoa phải ACTIVE và cùng cơ sở');
    if(s.roomId){const room=await db.collection('rooms').findOne({_id:s.roomId,facilityId:s.facilityId,status:'ACTIVE',roomType:'CONSULTATION'},{session});
      if(!room||(room.departmentId!==null&&(!(room.departmentId instanceof Types.ObjectId)||!room.departmentId.equals(specialty.departmentId))))throw new CatalogError('INVALID_REFERENCE','Phòng không còn phù hợp/hoạt động');}
  }
  private async related(db:mongo.Db,session:ClientSession|undefined,s:StoredSchedule,startAt:Date,endAt:Date) {
    const resources:mongo.Filter<StoredSlot>[]=[{practitionerId:s.practitionerId}];if(s.roomId)resources.push({roomId:s.roomId});
    const rows=await db.collection<StoredSlot>('appointment_slots').find({facilityId:s.facilityId,startAt:{$lt:endAt},endAt:{$gt:startAt},$or:resources},{...(session ? {session} : {}),maxTimeMS:3000}).limit(5001).toArray();
    if(rows.length>5000)throw new CatalogError('SLOT_DATA_INCONSISTENT','Quá 5000 slot liên quan; thu hẹp khoảng xử lý và kiểm tra dữ liệu');
    for(const row of rows)snapshotValid(row);
    return rows;
  }
  private matchingExisting(s:StoredSchedule,p:PlannedSlot,rows:StoredSlot[]):StoredSlot|null {
    let same:StoredSlot|null=null;
    for(const row of rows){
      const sameDoctor=row.practitionerId.equals(s.practitionerId);
      const sameRoom=p.roomId!==null&&row.roomId?.toHexString()===p.roomId;
      if(!(sameDoctor||sameRoom)||!(row.startAt<p.endAt&&p.startAt<row.endAt))continue;
      const exact=sameDoctor&&+row.startAt===+p.startAt&&+row.endAt===+p.endAt;
      if(exact&&row.scheduleId.equals(s._id)){
        if(same||row.scheduleVersion!==s.version||!row.specialtyId.equals(s.specialtyId)||row.mode!==p.mode||(row.roomId?.toHexString()??null)!==p.roomId||row.capacity!==p.capacity)
          throw new CatalogError('SLOT_DATA_INCONSISTENT','Slot hiện có không khớp phiên bản/cấu hình lịch; không ghi đè');
        same=row;continue;
      }
      throw new CatalogError('SLOT_CONFLICT',`Trùng thời gian bác sĩ/phòng với slot ${row._id.toHexString()}`);
    }
    return same;
  }
  // Read-only preview. Reuse the exact duplicate/conflict checks used by generate().
  async previewAvailability(facilityId:string,scheduleId:string,expectedVersion:number,slots:PlannedSlot[]):Promise<SlotPreviewAvailability[]> {
    const db=this.db();
    const s=await db.collection<StoredSchedule>('doctor_schedules').findOne({_id:new Types.ObjectId(scheduleId),facilityId:new Types.ObjectId(facilityId)},{maxTimeMS:2000});
    if(!s)throw new CatalogError('SCHEDULE_NOT_FOUND','Không tìm thấy lịch trong cơ sở');
    if(s.status!=='PUBLISHED')throw new CatalogError('INVALID_SCHEDULE_STATE','Lịch nguồn phải PUBLISHED');
    if(s.version!==expectedVersion)throw new CatalogError('VERSION_CONFLICT','Lịch nguồn đã thay đổi; tải lại và xem trước');
    if(!slots.length)return [];
    const related=await this.related(db,undefined,s,slots[0]!.startAt,slots[slots.length-1]!.endAt);
    return slots.map((p):SlotPreviewAvailability=>{
      try {
        const existing=this.matchingExisting(s,p,related);
        return existing ? {state:'EXISTING',existingSlotId:existing._id.toHexString(),existingStatus:existing.status,remainingCapacity:existing.capacity-existing.reservedCount} : {state:'NEW'};
      } catch(e:unknown) {
        if(e instanceof CatalogError && (e.code==='SLOT_CONFLICT'||e.code==='SLOT_DATA_INCONSISTENT'))return {state:'CONFLICT',conflictCode:e.code};
        throw e;
      }
    });
  }
  async generate(actor:CatalogActor,c:GenerateSlotsCommand,doctor:PractitionerView,correlationId:string):Promise<GenerationResult> {
    const db=this.db(),facilityId=new Types.ObjectId(actor.facilityId);
    try{return await this.connection.transaction(async session=>{
      const facility=await this.guard(db,session,facilityId);
      const old=await this.receipt(db,actor,c,session);if(old)return old;
      const s=await this.schedule(db,session,facilityId,new Types.ObjectId(c.scheduleId));
      if(s.version!==c.expectedScheduleVersion)throw new CatalogError('VERSION_CONFLICT','Lịch nguồn đã thay đổi; tải lại scheduleVersion');
      await this.eligible(db,session,s,facility.timezone,doctor);
      const now=new Date(),plan=planAppointmentSlots(scheduleView(s),s.timeZone,c,now);
      if(!plan.slots.length)throw new CatalogError('NO_FUTURE_SLOTS','Không còn slot tương lai trong khoảng yêu cầu');
      const related=await this.related(db,session,s,plan.slots[0]!.startAt,plan.slots[plan.slots.length-1]!.endAt);
      const created:StoredSlot[]=[];let existingCount=0;
      for(const p of plan.slots){
        if(this.matchingExisting(s,p,related)){existingCount++;continue;}
        const doc=new AppointmentSlotModel({_id:new Types.ObjectId(),facilityId,scheduleId:s._id,scheduleVersion:s.version,
          practitionerId:s.practitionerId,specialtyId:s.specialtyId,roomId:p.roomId?new Types.ObjectId(p.roomId):null,mode:p.mode,startAt:p.startAt,endAt:p.endAt,
          capacity:p.capacity,reservedCount:0,status:'OPEN',version:0,createdAt:now,updatedAt:now});
        await doc.validate();created.push(doc.toObject());
      }
      if(created.length)await db.collection<StoredSlot>('appointment_slots').insertMany(created,{session,ordered:true});
      const receipt:Receipt={_id:new Types.ObjectId(),facilityId,actorAccountId:new Types.ObjectId(actor.accountId),idempotencyKey:c.idempotencyKey,requestHash:requestHash(c),
        scheduleId:s._id,scheduleVersion:s.version,timeZone:s.timeZone,fromDate:c.fromDate,toDate:c.toDate,generatedAt:now,createdAt:now,
        createdCount:created.length,existingCount,skippedPastCount:plan.skippedPastCount,totalCandidateCount:plan.totalCandidateCount};
      await db.collection<Receipt>('slot_generation_requests').insertOne(receipt,{session});
      await this.audit(db,session,actor,'APPOINTMENT_SLOTS_GENERATED','DOCTOR_SCHEDULES',s._id,null,correlationId,now,
        {generationId:receipt._id.toHexString(),scheduleVersion:s.version,fromDate:c.fromDate,toDate:c.toDate,createdCount:created.length,existingCount,doctorVersionObserved:doctor.staffVersion});
      return {...replayResult(receipt,c),replayed:false};
    },{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000});}
    catch(e:unknown){
      if(e instanceof mongo.MongoServerError&&e.code===11000){
        if(e.keyPattern?.idempotencyKey===1){const replay=await this.replay(actor,c);if(replay)return replay;}
        if(e.keyPattern?.practitionerId===1)throw new CatalogError('SLOT_CONFLICT','Slot đã tồn tại; đọc lại kết quả trước khi gửi lại cùng key');
      }
      throw e;
    }
  }
  async setStatus(actor:CatalogActor,c:SlotStatusCommand,doctor:PractitionerView|null,correlationId:string) {
    const db=this.db(),facilityId=new Types.ObjectId(actor.facilityId);
    return this.connection.transaction(async session=>{
      const facility=await this.guard(db,session,facilityId),slots=db.collection<StoredSlot>('appointment_slots');
      const current=await slots.findOne({_id:new Types.ObjectId(c.slotId),facilityId},{session});
      if(!current)throw new CatalogError('SLOT_NOT_FOUND','Không tìm thấy slot trong cơ sở');snapshotValid(current);
      if(current.version!==c.expectedVersion)throw new CatalogError('VERSION_CONFLICT','Slot đã thay đổi; tải version mới');
      if(current.version>=2147483647)throw new CatalogError('VERSION_LIMIT_REACHED','Version slot đã đạt giới hạn');
      const target={BLOCK:'BLOCKED',UNBLOCK:'OPEN',CLOSE:'CLOSED'} as const;
      if(current.status===target[c.action])return {item:view(current),changed:false};
      if(current.status==='CLOSED'||current.status==='FULL'||(c.action==='BLOCK'&&current.status!=='OPEN')||(c.action==='UNBLOCK'&&current.status!=='BLOCKED'))throw new CatalogError('INVALID_SLOT_STATE','Trạng thái slot không cho phép thao tác');
      if(current.reservedCount!==0||await db.collection('appointments').findOne({facilityId,slotId:current._id,status:{$in:['REQUESTED','CONFIRMED','CHECKED_IN']}},{session,projection:{_id:1},maxTimeMS:2000}))throw new CatalogError('SLOT_IN_USE','Slot còn chỗ đã giữ/lịch hẹn; cần xử lý lịch hẹn trước');
      const now=new Date();
      if(c.action!=='CLOSE'&&current.startAt<=now)throw new CatalogError('INVALID_SLOT_STATE','Chỉ khóa/mở khóa slot chưa bắt đầu');
      if(c.action==='UNBLOCK'){
        const s=await this.schedule(db,session,facilityId,current.scheduleId);await this.eligible(db,session,s,facility.timezone,doctor);
        const date=localDate(current.startAt,s.timeZone);
        const expected=planAppointmentSlots(scheduleView(s),s.timeZone,{fromDate:date,toDate:date},now);
        const p=expected.slots.find(p=>+p.startAt===+current.startAt&&+p.endAt===+current.endAt);
        if(!p)throw new CatalogError('SLOT_DATA_INCONSISTENT','Slot không thuộc khoảng làm việc hiệu lực của lịch');
        const related=await this.related(db,session,s,current.startAt,current.endAt);
        const same=this.matchingExisting(s,p,related);
        if(!same||!same._id.equals(current._id))throw new CatalogError('SLOT_DATA_INCONSISTENT','Slot không còn khớp lịch nguồn');
      }
      const result=await slots.updateOne({_id:current._id,facilityId,version:c.expectedVersion,reservedCount:0,status:current.status},{$set:{status:target[c.action],updatedAt:now},$inc:{version:1}},{session});
      if(result.matchedCount!==1)throw new CatalogError('VERSION_CONFLICT','Slot đã thay đổi');
      const updated={...current,status:target[c.action],version:current.version+1,updatedAt:now};
      await this.audit(db,session,actor,`APPOINTMENT_SLOT_${c.action}`,'APPOINTMENT_SLOTS',current._id,c.reason,correlationId,now,
        {scheduleId:current.scheduleId.toHexString(),beforeVersion:current.version,afterVersion:updated.version,previousStatus:current.status,newStatus:updated.status});
      return {item:view(updated),changed:true};
    },{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000});
  }
  private async audit(db:mongo.Db,session:ClientSession,actor:CatalogActor,action:string,targetType:string,targetId:Types.ObjectId,reason:string|null,correlationId:string,at:Date,metadata:object) {
    await db.collection('audit_events').insertOne({_id:new Types.ObjectId(),facilityId:new Types.ObjectId(actor.facilityId),actorId:new Types.ObjectId(actor.accountId),actorRoleSnapshot:'STAFF',
      action,targetType,targetId:targetId.toHexString(),outcome:'SUCCESS',reason,correlationId,createdAt:at,occurredAt:at,metadata:{staffId:actor.staffId,...metadata}},{session});
  }
}
