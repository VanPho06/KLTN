import { randomUUID } from 'node:crypto';
import { Types, mongo, type Connection, type ClientSession } from 'mongoose';
import { DoctorScheduleModel, type DoctorScheduleRecord } from '../models/doctor-schedule.model.js';
import type { CatalogActor } from '../../../../application/ports/catalog-authorization.port.js';
import type { DoctorScheduleRepository, DoctorScheduleView, DoctorScheduleQuery, ScheduleCommand, PractitionerView, ScheduleReviewCommand, ScheduleReviewResult } from '../../../../application/ports/doctor-schedule.repository.js';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
import { localDate, localClock, nextDate, expandSchedule, firstOverlap, type ScheduleConfiguration, type WorkingInterval } from '../../../../domain/scheduling/doctor-schedule.js';
import { departmentSpecialtyIds } from './department-specialty-filter.js';
type Stored = DoctorScheduleRecord & {_id: Types.ObjectId};
export function scheduleView(r: Stored): DoctorScheduleView {
  return {id:r._id.toHexString(),facilityId:r.facilityId.toHexString(),practitionerId:r.practitionerId.toHexString(),specialtyId:r.specialtyId.toHexString(),roomId:r.roomId?.toHexString() ?? null,
    timeZone:r.timeZone,validFrom:r.validFrom.toISOString(),validTo:r.validTo.toISOString(),validFromDate:localDate(r.validFrom,r.timeZone),validToDate:localDate(r.validTo,r.timeZone),
    weeklyWindows:r.weeklyWindows,exceptions:r.exceptions,slotDurationMinutes:Number(r.slotDurationMinutes),capacityPerSlot:Number(r.capacityPerSlot),
    status:r.status,version:Number(r.version),createdAt:r.createdAt.toISOString(),updatedAt:r.updatedAt.toISOString()};
}
function storedConfig(c: ScheduleConfiguration, timeZone: string) {
  const utc = localClock(timeZone);
  return {roomId:c.roomId ? new Types.ObjectId(c.roomId) : null,validFrom:utc(c.validFromDate,0),validTo:utc(c.validToDate,0),timeZone,
    weeklyWindows:c.weeklyWindows,exceptions:c.exceptions,slotDurationMinutes:c.slotDurationMinutes,capacityPerSlot:c.capacityPerSlot};
}
export class MongoDoctorScheduleRepository implements DoctorScheduleRepository {
  constructor(private readonly connection: Connection) {}
  private db() {
    const db = this.connection.db;
    if (!db || db.databaseName !== 'shms_access') throw new CatalogError('CATALOG_STORAGE_NOT_READY','Storage S2 chưa sẵn sàng');
    return db;
  }
  async list(facilityId: string, query: DoctorScheduleQuery) {
    const filter: mongo.Filter<Stored> = {facilityId:new Types.ObjectId(facilityId)};
    if (query.practitionerId) filter.practitionerId = new Types.ObjectId(query.practitionerId);
    if (query.departmentId) {
      filter.specialtyId = { $in: await departmentSpecialtyIds(this.db(), facilityId, query.departmentId, query.specialtyId) };
    } else if (query.specialtyId) filter.specialtyId = new Types.ObjectId(query.specialtyId);
    if (query.status) filter.status = query.status;
    const rows = await this.db().collection<Stored>('doctor_schedules').find(filter,{maxTimeMS:2000})
      .sort({validFrom:1,_id:1}).skip((query.page-1)*query.limit).limit(query.limit+1).toArray();
    return {items:rows.slice(0,query.limit).map(scheduleView),page:query.page,limit:query.limit,hasMore:rows.length>query.limit};
  }
  async findById(facilityId: string, id: string) {
    const row = await this.db().collection<Stored>('doctor_schedules').findOne({_id:new Types.ObjectId(id),facilityId:new Types.ObjectId(facilityId)},{maxTimeMS:2000});
    return row ? scheduleView(row) : null;
  }
  // Read-only advisory review. Publication repeats all checks under its write transaction.
  async review(actor: CatalogActor, command: ScheduleReviewCommand, doctor: PractitionerView): Promise<ScheduleReviewResult> {
    const db = this.db(), facilityId = new Types.ObjectId(actor.facilityId), now = new Date();
    const facility = await db.collection('facilities').findOne({_id:facilityId,status:'ACTIVE'},{maxTimeMS:2000});
    if (!facility || typeof facility.timezone !== 'string' || !facility.timezone) throw new CatalogError('FACILITY_NOT_AVAILABLE','Cơ sở chưa hoạt động hoặc thiếu timezone');
    const collection = db.collection<Stored>('doctor_schedules');
    let candidate: Stored;
    if (command.operation === 'CREATE') {
      candidate = new DoctorScheduleModel({_id:new Types.ObjectId(),facilityId,
        practitionerId:new Types.ObjectId(command.practitionerId),specialtyId:new Types.ObjectId(command.specialtyId),
        ...storedConfig(command.fields,facility.timezone),status:'DRAFT',version:0,createdAt:now,updatedAt:now}).toObject();
    } else {
      const current = await collection.findOne({_id:new Types.ObjectId(command.id),facilityId},{maxTimeMS:2000});
      if (!current) throw new CatalogError('SCHEDULE_NOT_FOUND','Không tìm thấy lịch trong cơ sở');
      if (current.version !== command.expectedVersion) throw new CatalogError('VERSION_CONFLICT','Lịch đã thay đổi; tải lại phiên bản mới');
      if (!Number.isSafeInteger(current.version) || current.version >= 2147483647) throw new CatalogError('VERSION_LIMIT_REACHED','Version không hợp lệ');
      if (!['DRAFT','SUSPENDED'].includes(current.status)) throw new CatalogError('INVALID_SCHEDULE_STATE','Chỉ sửa lịch DRAFT/SUSPENDED');
      if (await db.collection('appointment_slots').findOne({facilityId,scheduleId:current._id},{projection:{_id:1},maxTimeMS:2000})) throw new CatalogError('SCHEDULE_HAS_SLOTS','Lịch đã sinh slot; không sửa trực tiếp');
      if (current.timeZone !== facility.timezone) throw new CatalogError('INVALID_REFERENCE','Timezone cơ sở đã đổi; cần xử lý lịch cũ trước');
      candidate = {...current,...storedConfig(command.fields,current.timeZone)};
    }
    if (doctor.practitionerId !== candidate.practitionerId.toHexString() || !doctor.specialtyIds.includes(candidate.specialtyId.toHexString())) throw new CatalogError('INVALID_REFERENCE','Bác sĩ/chuyên khoa chưa được IAM xác nhận');
    await this.references(db,undefined,candidate);
    const config = scheduleView(candidate), intervals = expandSchedule(config,candidate.timeZone);
    await new DoctorScheduleModel(candidate).validate();
    let issue: ScheduleReviewResult['issue'] = null;
    if (!intervals.some(x=>x.endAt > now)) issue = {code:'INVALID_SCHEDULE_STATE',message:'Không còn khoảng làm việc trong tương lai để công bố'};
    else {
      try { await this.noConflict(db,undefined,candidate,intervals); }
      catch (error) {
        if (error instanceof CatalogError && error.code === 'SCHEDULE_CONFLICT') issue = {code:error.code,message:error.message};
        else throw error;
      }
    }
    const totalMinutes = intervals.reduce((n,x)=>n+x.endMinute-x.startMinute,0);
    const weeklyMinutes = config.weeklyWindows.reduce((n,x)=>n+x.endMinute-x.startMinute,0);
    const totalSlots = totalMinutes/config.slotDurationMinutes;
    return {previewOnly:true,checkedAt:now.toISOString(),timeZone:candidate.timeZone,canPublish:issue===null,issue,
      workingDays:new Set(intervals.map(x=>x.date)).size,totalMinutes,totalSlots,totalCapacity:totalSlots*config.capacityPerSlot,
      weeklyMinutes,weeklySlots:weeklyMinutes/config.slotDurationMinutes};
  }
  async mutate(actor: CatalogActor, command: ScheduleCommand, doctor: PractitionerView|null, correlationId: string) {
    const db = this.db(), facilityId = new Types.ObjectId(actor.facilityId);
    return this.connection.transaction(async session=>{
      // Điểm ghi chung với S2.3/4: hai lần công bố hoặc ngừng phòng/khoa không được cùng vượt kiểm tra.
      const guard = await db.collection('catalog_write_guards').updateOne({_id:facilityId},{$set:{changeToken:randomUUID(),updatedAt:new Date()}},{session});
      if (guard.matchedCount !== 1) throw new CatalogError('CATALOG_STORAGE_NOT_READY','Chạy db:indexes trước');
      const facility = await db.collection('facilities').findOne({_id:facilityId,status:'ACTIVE'},{session});
      if (!facility || typeof facility.timezone !== 'string') throw new CatalogError('FACILITY_NOT_AVAILABLE','Cơ sở chưa hoạt động hoặc thiếu timezone');
      const collection = db.collection<Stored>('doctor_schedules'), now = new Date();
      let current: Stored|null = null;
      if (command.operation !== 'CREATE') {
        current = await collection.findOne({_id:new Types.ObjectId(command.id),facilityId},{session});
        if (!current) throw new CatalogError('SCHEDULE_NOT_FOUND','Không tìm thấy lịch trong cơ sở');
        if (current.version !== command.expectedVersion) throw new CatalogError('VERSION_CONFLICT','Lịch đã thay đổi; tải lại phiên bản mới');
        if (!Number.isSafeInteger(current.version) || current.version >= 2147483647) throw new CatalogError('VERSION_LIMIT_REACHED','Version không hợp lệ');
        // S2.5 chưa có quy trình xử lý slot/lịch hẹn khi thay lịch. Chặn tất cả slot, kể cả đã đóng.
        if (await db.collection('appointment_slots').findOne({facilityId,scheduleId:current._id},{session,projection:{_id:1},maxTimeMS:2000})) {
          throw new CatalogError('SCHEDULE_HAS_SLOTS','Lịch đã sinh slot; cần quy trình điều chỉnh slot/lịch hẹn ở bước sau');
        }
      }
      let candidate: Stored;
      if (command.operation === 'CREATE') {
        candidate = new DoctorScheduleModel({_id:new Types.ObjectId(),facilityId,
          practitionerId:new Types.ObjectId(command.practitionerId),specialtyId:new Types.ObjectId(command.specialtyId),
          ...storedConfig(command.fields,facility.timezone),status:'DRAFT',version:0,createdAt:now,updatedAt:now}).toObject();
      } else {
        candidate = {...current!};
        if (command.operation === 'UPDATE') {
          if (!['DRAFT','SUSPENDED'].includes(candidate.status)) throw new CatalogError('INVALID_SCHEDULE_STATE','Chỉ sửa lịch DRAFT/SUSPENDED');
          if (candidate.timeZone !== facility.timezone) throw new CatalogError('INVALID_REFERENCE','Timezone cơ sở đã đổi; cần xử lý lịch cũ trước');
          Object.assign(candidate,storedConfig(command.fields,candidate.timeZone));
        } else {
          const target = {PUBLISH:'PUBLISHED',SUSPEND:'SUSPENDED',EXPIRE:'EXPIRED'} as const;
          if (command.operation === 'PUBLISH' && !['DRAFT','SUSPENDED'].includes(candidate.status)) throw new CatalogError('INVALID_SCHEDULE_STATE','Chỉ công bố lịch DRAFT/SUSPENDED');
          if (command.operation === 'SUSPEND' && candidate.status !== 'PUBLISHED') throw new CatalogError('INVALID_SCHEDULE_STATE','Chỉ tạm ngừng lịch PUBLISHED');
          if (command.operation === 'EXPIRE') {
            if (candidate.status === 'EXPIRED' || now < localClock(candidate.timeZone)(nextDate(localDate(candidate.validTo,candidate.timeZone)),0)) {
              throw new CatalogError('INVALID_SCHEDULE_STATE','Chỉ đánh dấu hết hạn sau khi ngày hiệu lực cuối đã kết thúc');
            }
          }
          candidate.status = target[command.operation];
        }
      }
      if (['CREATE','UPDATE','PUBLISH'].includes(command.operation)) {
        if (!doctor || doctor.practitionerId !== candidate.practitionerId.toHexString() || !doctor.specialtyIds.includes(candidate.specialtyId.toHexString())) throw new CatalogError('INVALID_REFERENCE','Bác sĩ/chuyên khoa chưa được IAM xác nhận');
        await this.references(db,session,candidate);
        const v = scheduleView(candidate), intervals = expandSchedule(v,candidate.timeZone);
        if (command.operation === 'PUBLISH') {
          if (candidate.timeZone !== facility.timezone) throw new CatalogError('INVALID_REFERENCE','Timezone cơ sở không còn khớp lịch');
          if (!intervals.some(x=>x.endAt > now)) throw new CatalogError('INVALID_SCHEDULE_STATE','Không còn khoảng làm việc trong tương lai để công bố');
          await this.noConflict(db,session,candidate,intervals);
        }
      }
      const document = new DoctorScheduleModel(candidate); await document.validate();
      candidate = document.toObject();
      if (current && command.operation === 'UPDATE' && JSON.stringify(storedConfig(scheduleView(current),current.timeZone)) === JSON.stringify(storedConfig(scheduleView(candidate),candidate.timeZone))) {
        return {item:scheduleView(current),changed:false};
      }
      if (!current) await collection.insertOne(candidate,{session});
      else {
        candidate.version = current.version+1; candidate.updatedAt = now;
        const {_id,version,createdAt,...fields} = candidate;
        const update = await collection.updateOne({_id:current._id,facilityId,version:current.version},{$set:fields,$inc:{version:1}},{session});
        if (update.matchedCount !== 1) throw new CatalogError('VERSION_CONFLICT','Lịch đã thay đổi');
      }
      await db.collection('audit_events').insertOne({_id:new Types.ObjectId(),facilityId,actorId:new Types.ObjectId(actor.accountId),actorRoleSnapshot:'STAFF',
        action:`DOCTOR_SCHEDULE_${command.operation}`,targetType:'DOCTOR_SCHEDULES',targetId:candidate._id.toHexString(),outcome:'SUCCESS',
        reason:'reason' in command ? command.reason : null,correlationId,createdAt:now,occurredAt:now,
        metadata:{staffId:actor.staffId,beforeVersion:current?.version ?? null,afterVersion:candidate.version,previousStatus:current?.status ?? null,newStatus:candidate.status,
          practitionerId:candidate.practitionerId.toHexString(),doctorVersionObserved:doctor?.staffVersion ?? null}}, {session});
      return {item:scheduleView(candidate),changed:true};
    },{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000});
  }
  private async references(db: mongo.Db, session: ClientSession|undefined, s: Stored) {
    const specialty = await db.collection('specialties').findOne({_id:s.specialtyId,facilityId:s.facilityId,status:'ACTIVE'},{...(session ? {session} : {}),maxTimeMS:2000});
    if (!specialty || !(specialty.departmentId instanceof Types.ObjectId) || !await db.collection('departments').findOne({_id:specialty.departmentId,facilityId:s.facilityId,status:'ACTIVE'},{...(session ? {session} : {}),projection:{_id:1},maxTimeMS:2000})) {
      throw new CatalogError('INVALID_REFERENCE','Chuyên khoa và khoa phải ACTIVE, cùng cơ sở');
    }
    if (s.roomId) {
      const room = await db.collection('rooms').findOne({_id:s.roomId,facilityId:s.facilityId,status:'ACTIVE',roomType:'CONSULTATION'},{...(session ? {session} : {}),maxTimeMS:2000});
      if (!room || (room.departmentId !== null && (!(room.departmentId instanceof Types.ObjectId) || !room.departmentId.equals(specialty.departmentId)))) {
        throw new CatalogError('INVALID_REFERENCE','Phòng phải ACTIVE, loại CONSULTATION, cùng cơ sở và cùng khoa hoặc là phòng dùng chung');
      }
    }
  }
  private async noConflict(db: mongo.Db, session: ClientSession|undefined, candidate: Stored, intervals: WorkingInterval[]) {
    const ors: mongo.Filter<Stored>[] = [{practitionerId:candidate.practitionerId}];
    if (candidate.roomId) ors.push({roomId:candidate.roomId});
    const rows = await db.collection<Stored>('doctor_schedules').find({facilityId:candidate.facilityId,_id:{$ne:candidate._id},status:'PUBLISHED',
      validFrom:{$lte:candidate.validTo},validTo:{$gte:candidate.validFrom},$or:ors},{...(session ? {session} : {}),maxTimeMS:3000}).limit(101).toArray();
    if (rows.length > 100) throw new CatalogError('SCHEDULE_CHECK_LIMIT','Quá 100 lịch liên quan; cần thu hẹp khoảng hiệu lực hoặc tối ưu truy vấn trước khi công bố');
    for (const other of rows) {
      if (other.timeZone !== candidate.timeZone) throw new CatalogError('INVALID_REFERENCE','Lịch liên quan có timezone khác; cần kiểm tra dữ liệu');
      const conflict = firstOverlap(intervals,expandSchedule(scheduleView(other),other.timeZone),other.practitionerId.equals(candidate.practitionerId));
      if (conflict) throw new CatalogError('SCHEDULE_CONFLICT',`Trùng bác sĩ/phòng với lịch ${other._id.toHexString()} từ ${conflict.startAt.toISOString()} đến ${conflict.endAt.toISOString()}`);
    }
  }
}
