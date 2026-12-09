import { isPatientActor, type BookingActor } from '../../../../application/ports/booking-actor.js';
import type { AppointmentRescheduleRepository, RescheduleAppointmentCommand, RescheduleResult, RescheduleSummary } from '../../../../application/ports/appointment-reschedule.repository.js';
import { createHash, randomUUID } from 'node:crypto';
import { Types, mongo, type Connection, type ClientSession } from 'mongoose';
import type { CatalogActor } from '../../../../application/ports/catalog-authorization.port.js';
import type { PractitionerView } from '../../../../application/ports/doctor-schedule.repository.js';
import type { AppointmentRepository, AppointmentView, AppointmentQuery, CreateAppointmentCommand, CancelAppointmentCommand, BookingPatient, BookingResult, BookingSummary } from '../../../../application/ports/appointment.repository.js';
import { CatalogError } from '../../../../application/errors/catalog.error.js';
import { CAPACITY_STATUSES, serviceFitsSlot, canRescheduleAppointment } from '../../../../domain/scheduling/appointment.js';
import { canStaffModifyAppointment, canMarkNoShow, noShowEligibleAt, readNoShowGraceMinutes, slotAfterRelease } from '../../../../domain/scheduling/appointment-lifecycle.policy.js';
import { localDate } from '../../../../domain/scheduling/doctor-schedule.js';
import { planAppointmentSlots } from '../../../../domain/scheduling/appointment-slot.js';
import { AppointmentModel, type AppointmentRecord } from '../models/appointment.model.js';
import type { AppointmentSlotRecord } from '../models/appointment-slot.model.js';
import type { DoctorScheduleRecord } from '../models/doctor-schedule.model.js';
import type { ServiceCatalogRecord } from '../models/service-catalog.model.js';
import { snapshotValid } from './mongo-appointment-slot.repository.js';
import { scheduleView } from './mongo-doctor-schedule.repository.js';
import { appointmentSearchPatterns } from './appointment-search-patterns.js';
import { assertPatientAppointmentAvailable } from './patient-appointment-availability.js';
type StoredAppointment = AppointmentRecord & { _id: Types.ObjectId };
type StoredSlot = AppointmentSlotRecord & { _id: Types.ObjectId };
interface BookingReceipt {
  _id: Types.ObjectId; facilityId: Types.ObjectId; actorAccountId: Types.ObjectId;
  appointmentId: Types.ObjectId; idempotencyKey: string; requestHash: string; booking: BookingSummary; createdAt: Date;
}
interface RescheduleReceipt {
  _id: Types.ObjectId; facilityId: Types.ObjectId; actorAccountId: Types.ObjectId;
  originalAppointmentId: Types.ObjectId; newAppointmentId: Types.ObjectId;
  idempotencyKey: string; requestHash: string; summary: RescheduleSummary; createdAt: Date;
}
function rescheduleHash(c: RescheduleAppointmentCommand) {
  return createHash('sha256').update(JSON.stringify(['shms:appointment-reschedule:v1', c.appointmentId, c.expectedVersion, c.newSlotId, c.reason])).digest('hex');
}
function requestHash(c: CreateAppointmentCommand) {
  return createHash('sha256').update(JSON.stringify(['shms:appointment-booking:v1', c.patientId, c.slotId, c.serviceId, c.reason])).digest('hex');
}
function view(a: StoredAppointment): AppointmentView {
  return {
    id: a._id.toHexString(), facilityId: a.facilityId.toHexString(), appointmentCode: a.appointmentCode,
    patientId: a.patientId.toHexString(), slotId: a.slotId.toHexString(), practitionerId: a.practitionerId.toHexString(), specialtyId: a.specialtyId.toHexString(), serviceId: a.serviceId.toHexString(),
    startAt: a.startAt.toISOString(), endAt: a.endAt.toISOString(), mode: a.mode, timeZone: a.timeZone,
    status: a.status, source: a.source, reason: a.reason, patientSnapshot: a.patientSnapshot, serviceSnapshot: a.serviceSnapshot,
    checkedInAt: a.checkedInAt?.toISOString() ?? null, cancelledAt: a.cancelledAt?.toISOString() ?? null, cancelReason: a.cancelReason, version: a.version,
    noShowAt: a.noShowAt?.toISOString() ?? null, noShowReason: a.noShowReason ?? null,
    noShowEligibleAt: noShowEligibleAt(a.startAt, readNoShowGraceMinutes(process.env.S2_APPOINTMENT_NO_SHOW_GRACE_MINUTES)).toISOString(),
    rescheduledFromId: a.rescheduledFromId?.toHexString() ?? null, rescheduledToId: a.rescheduledToId?.toHexString() ?? null,
    rescheduledAt: a.rescheduledAt?.toISOString() ?? null, rescheduleReason: a.rescheduleReason ?? null, rescheduledBy: a.rescheduledBy?.toHexString() ?? null,
    createdAt: a.createdAt.toISOString(), updatedAt: a.updatedAt.toISOString()
  };
}
export class MongoAppointmentRepository implements AppointmentRepository, AppointmentRescheduleRepository {
  constructor(private readonly connection: Connection) { }
  private db() {
    const db = this.connection.db;
    if (!db || db.databaseName !== 'shms_access') throw new CatalogError('CATALOG_STORAGE_NOT_READY', 'Storage S2 chưa sẵn sàng');
    return db;
  }
  private async receipt(actor: BookingActor, c: CreateAppointmentCommand, session?: ClientSession): Promise<BookingResult | null> {
    const r = await this.db().collection<BookingReceipt>('appointment_booking_requests').findOne({
      facilityId: new Types.ObjectId(actor.facilityId), actorAccountId: new Types.ObjectId(actor.accountId), idempotencyKey: c.idempotencyKey,
    }, { ...(session ? { session } : {}), maxTimeMS: 2000 });
    if (!r) return null;
    if (isPatientActor(actor) && r.booking.patientId !== actor.patientId) throw new CatalogError('APPOINTMENT_NOT_FOUND', 'Không tìm thấy lịch hẹn');
    if (r.requestHash !== requestHash(c)) throw new CatalogError('IDEMPOTENCY_CONFLICT', 'Key đã dùng cho nội dung đặt lịch khác');
    return { booking: r.booking, replayed: true };
  }
  replay(actor: BookingActor, c: CreateAppointmentCommand) { return this.receipt(actor, c); }
  async findById(facilityId: string, id: string) {
    const r = await this.db().collection<StoredAppointment>('appointments').findOne({ _id: new Types.ObjectId(id), facilityId: new Types.ObjectId(facilityId) }, { maxTimeMS: 2000 });
    return r ? view(r) : null;
  }
  async list(facilityId: string, q: AppointmentQuery) {
    const filter: mongo.Filter<StoredAppointment> = { facilityId: new Types.ObjectId(facilityId), startAt: { $gte: q.fromAt, $lt: q.toAt } };
    for (const k of ['patientId', 'practitionerId', 'slotId'] as const) if (q[k]) filter[k] = new Types.ObjectId(q[k]);
    if (q.status) filter.status = q.status;
    if (q.appointmentCode) filter.appointmentCode = q.appointmentCode;
    if (q.appointmentCodeContains) {
      // Escape user text: this is a literal substring, not a user-controlled regex.
      filter.appointmentCode = new RegExp(q.appointmentCodeContains.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), 'i');
    }
    if (q.search) {
      const patterns = appointmentSearchPatterns(q.search);
      filter.$or = [
        { appointmentCode: patterns.code },
        { 'patientSnapshot.fullName': patterns.name },
        { patientId: { $in: (q.searchPatientIds ?? []).map(id => new Types.ObjectId(id)) } },
      ];
    }
    const rows = await this.db().collection<StoredAppointment>('appointments').find(filter, { maxTimeMS: 2000 }).sort({ startAt: 1, _id: 1 }).skip((q.page - 1) * q.limit).limit(q.limit + 1).toArray();
    return { items: rows.slice(0, q.limit).map(view), page: q.page, limit: q.limit, hasMore: rows.length > q.limit };
  }
  private async guard(db: mongo.Db, session: ClientSession, facilityId: Types.ObjectId) {
    // Cùng điểm ghi với lịch, slot và danh mục; chống hai transaction cùng thấy chỗ trống.
    const g = await db.collection('catalog_write_guards').updateOne({ _id: facilityId }, { $set: { changeToken: randomUUID(), updatedAt: new Date() } }, { session });
    if (g.matchedCount !== 1) throw new CatalogError('CATALOG_STORAGE_NOT_READY', 'Chạy db:indexes để chuẩn bị guard cơ sở');
    const f = await db.collection('facilities').findOne({ _id: facilityId, status: 'ACTIVE' }, { session });
    if (!f || typeof f.timezone !== 'string' || !f.timezone) throw new CatalogError('FACILITY_NOT_AVAILABLE', 'Cơ sở chưa hoạt động');
    return f;
  }
  private async readSlot(db: mongo.Db, session: ClientSession, facilityId: Types.ObjectId, slotId: Types.ObjectId) {
    const s = await db.collection<StoredSlot>('appointment_slots').findOne({ _id: slotId, facilityId }, { session });
    if (!s) throw new CatalogError('SLOT_NOT_FOUND', 'Không tìm thấy slot trong cơ sở');
    snapshotValid(s);
    if (s.version >= 2147483647) throw new CatalogError('VERSION_LIMIT_REACHED', 'Version slot đạt giới hạn');
    return s;
  }
  private async checkCounter(db: mongo.Db, session: ClientSession, s: StoredSlot) {
    const live = await db.collection('appointments').find({ facilityId: s.facilityId, slotId: s._id, status: { $in: [...CAPACITY_STATUSES] } }, { session, projection: { _id: 1 }, maxTimeMS: 2000 }).limit(s.capacity + 1).toArray();
    if (live.length !== s.reservedCount) throw new CatalogError('SLOT_DATA_INCONSISTENT', 'Số lịch đã giữ chỗ không khớp reservedCount; cần đối soát dữ liệu');
  }
  private async eligible(db: mongo.Db, session: ClientSession, s: StoredSlot, zone: string, doctor: PractitionerView, now: Date) {
    if (s.status !== 'OPEN' || s.reservedCount >= s.capacity || s.startAt <= now) throw new CatalogError('SLOT_NOT_BOOKABLE', 'Slot đã đầy, bị khóa, đóng hoặc đã bắt đầu');
    const schedule = await db.collection<DoctorScheduleRecord & { _id: Types.ObjectId }>('doctor_schedules').findOne({ _id: s.scheduleId, facilityId: s.facilityId }, { session });
    if (!schedule || schedule.status !== 'PUBLISHED' || schedule.version !== s.scheduleVersion || schedule.timeZone !== zone ||
      !schedule.practitionerId.equals(s.practitionerId) || !schedule.specialtyId.equals(s.specialtyId) || schedule.capacityPerSlot !== s.capacity ||
      (schedule.roomId?.toHexString() ?? null) !== (s.roomId?.toHexString() ?? null)) throw new CatalogError('SLOT_DATA_INCONSISTENT', 'Slot không khớp lịch nguồn đã công bố');
    if (doctor.practitionerId !== s.practitionerId.toHexString() || !doctor.specialtyIds.includes(s.specialtyId.toHexString())) throw new CatalogError('INVALID_REFERENCE', 'Bác sĩ/chuyên khoa chưa được IAM xác nhận');
    const day = localDate(s.startAt, zone);
    const plan = planAppointmentSlots(scheduleView(schedule), zone, { fromDate: day, toDate: day }, now);
    if (!plan.slots.some(p => +p.startAt === +s.startAt && +p.endAt === +s.endAt && p.mode === s.mode && p.roomId === (s.roomId?.toHexString() ?? null))) throw new CatalogError('SLOT_DATA_INCONSISTENT', 'Slot nằm ngoài giờ làm hoặc trong khoảng nghỉ');
    const specialty = await db.collection('specialties').findOne({ _id: s.specialtyId, facilityId: s.facilityId, status: 'ACTIVE' }, { session });
    if (!specialty || !(specialty.departmentId instanceof Types.ObjectId) ||
      !await db.collection('departments').findOne({ _id: specialty.departmentId, facilityId: s.facilityId, status: 'ACTIVE' }, { session })) throw new CatalogError('INVALID_REFERENCE', 'Khoa/chuyên khoa chưa hoạt động');
    if (s.roomId) {
      const room = await db.collection('rooms').findOne({ _id: s.roomId, facilityId: s.facilityId, status: 'ACTIVE', roomType: 'CONSULTATION' }, { session });
      if (!room || (room.departmentId !== null && (!(room.departmentId instanceof Types.ObjectId) || !room.departmentId.equals(specialty.departmentId)))) throw new CatalogError('INVALID_REFERENCE', 'Phòng khám không phù hợp');
    }
    return specialty.departmentId;
  }

  async createInSession(
    actor: BookingActor,
    c: CreateAppointmentCommand,
    patient: BookingPatient,
    doctor: PractitionerView,
    correlationId: string,
    session: ClientSession,
    origin?: 'AI_JOURNEY'
  ): Promise<BookingResult> {
    if(origin==='AI_JOURNEY' && (isPatientActor(actor) || !['DOCTOR','RECEPTIONIST'].includes(actor.jobType??''))) {
      throw new CatalogError('FORBIDDEN','Nguồn AI Journey chỉ dành cho bác sĩ hoặc lễ tân');
    }
    if (!session.inTransaction()) {
      throw new CatalogError(
        "INVALID_TRANSACTION",
        "Booking phải được thực hiện trong transaction"
      );
    }

    const db = this.db();
    const facilityId = new Types.ObjectId(actor.facilityId);

    const facility = await this.guard(db, session, facilityId);

    const old = await this.receipt(actor, c, session);
    if (old) return old;

    const s = await this.readSlot(
      db,
      session,
      facilityId,
      new Types.ObjectId(c.slotId)
    );

    const now = new Date();

    if (isPatientActor(actor) && actor.patientId !== c.patientId) {
      throw new CatalogError(
        "FORBIDDEN",
        "Bệnh nhân không được đặt lịch thay người khác"
      );
    }

    if (patient.patientId !== c.patientId) {
      throw new CatalogError(
        "PATIENT_NOT_ELIGIBLE",
        "Hồ sơ bệnh nhân không khớp"
      );
    }

    const departmentId = await this.eligible(
      db,
      session,
      s,
      facility.timezone,
      doctor,
      now
    );

    await this.checkCounter(db, session, s);

    const service = await db
      .collection<ServiceCatalogRecord & {
        _id: Types.ObjectId;
      }>("service_catalogs")
      .findOne(
        {
          _id: new Types.ObjectId(c.serviceId),
          facilityId,
          status: "ACTIVE",
        },
        { session }
      );

    if (
      !service ||
      !(service.specialtyId instanceof Types.ObjectId) ||
      !service.specialtyId.equals(s.specialtyId) ||
      !(service.departmentId instanceof Types.ObjectId) ||
      !service.departmentId.equals(departmentId) ||
      !serviceFitsSlot(service, s)
    ) {
      throw new CatalogError(
        "SERVICE_NOT_BOOKABLE",
        "Dịch vụ không phù hợp với slot"
      );
    }

    const patientId = new Types.ObjectId(c.patientId);

    await assertPatientAppointmentAvailable(db,facilityId,patientId,s.startAt,s.endAt,now,session);

    const id = new Types.ObjectId();

    const document = new AppointmentModel({
      _id: id,
      facilityId,
      appointmentCode: `APT-${id.toHexString().toUpperCase()}`,
      patientId,
      slotId: s._id,
      practitionerId: s.practitionerId,
      specialtyId: s.specialtyId,
      serviceId: service._id,
      startAt: s.startAt,
      endAt: s.endAt,
      mode: s.mode,
      timeZone: facility.timezone,
      status: "CONFIRMED",
      source: origin ?? (isPatientActor(actor)
        ? "PATIENT"
        : "RECEPTIONIST"),
      reason: c.reason,
      patientSnapshot: {
        patientCode: patient.patientCode,
        fullName: patient.fullName,
        version: patient.patientVersion,
      },
      serviceSnapshot: {
        serviceCode: service.serviceCode,
        name: service.name,
        durationMinutes: service.durationMinutes,
        version: service.version,
      },
      createdBy: new Types.ObjectId(actor.accountId),
      cancelledBy: null,
      cancelledAt: null,
      cancelReason: null,
      checkedInAt: null,
      rescheduledFromId: null,
      version: 0,
      createdAt: now,
      updatedAt: now,
    });

    await document.validate();
    const a = document.toObject();

    const update = await db
      .collection<StoredSlot>("appointment_slots")
      .updateOne(
        {
          _id: s._id,
          facilityId,
          status: "OPEN",
          version: s.version,
          reservedCount: s.reservedCount,
          startAt: { $gt: now },
        },
        {
          $inc: {
            reservedCount: 1,
            version: 1,
          },
          $set: {
            status:
              s.reservedCount + 1 === s.capacity
                ? "FULL"
                : "OPEN",
            updatedAt: now,
          },
        },
        { session }
      );

    if (update.modifiedCount !== 1) {
      throw new CatalogError(
        "SLOT_NOT_BOOKABLE",
        "Slot đã thay đổi, cần tải lại danh sách"
      );
    }

    await db
      .collection<StoredAppointment>("appointments")
      .insertOne(a, { session });

    const booking: BookingSummary = {
      appointmentId: id.toHexString(),
      appointmentCode: a.appointmentCode,
      patientId: c.patientId,
      slotId: c.slotId,
      startAt: a.startAt.toISOString(),
      endAt: a.endAt.toISOString(),
      createdAt: now.toISOString(),
      statusAtBooking: "CONFIRMED",
    };

    await db.collection<BookingReceipt>(
      "appointment_booking_requests"
    ).insertOne(
      {
        _id: new Types.ObjectId(),
        facilityId,
        actorAccountId: new Types.ObjectId(actor.accountId),
        appointmentId: id,
        idempotencyKey: c.idempotencyKey,
        requestHash: requestHash(c),
        booking,
        createdAt: now,
      },
      { session }
    );

    await this.audit(
      db,
      session,
      actor,
      a,
      "APPOINTMENT_CONFIRMED",
      null,
      correlationId,
      now,
      {
        slotVersionBefore: s.version,
        slotVersionAfter: s.version + 1,
        patientVersionObserved: patient.patientVersion,
        doctorVersionObserved: doctor.staffVersion,
      }
    );

    return {
      booking,
      replayed: false,
    };
  }


  async create(
    actor: BookingActor,
    c: CreateAppointmentCommand,
    patient: BookingPatient,
    doctor: PractitionerView,
    correlationId: string
  ): Promise<BookingResult> {
    try {
      return await this.connection.transaction(
        session =>
          this.createInSession(
            actor,
            c,
            patient,
            doctor,
            correlationId,
            session
          ),
        {
          readPreference: "primary",
          readConcern: { level: "snapshot" },
          writeConcern: { w: "majority" },
          maxCommitTimeMS: 5000,
        }
      );
    } catch (e: unknown) {
      if (
        e instanceof mongo.MongoServerError &&
        e.code === 11000
      ) {
        if (e.keyPattern?.idempotencyKey === 1) {
          const replay = await this.replay(actor, c);
          if (replay) return replay;
        }

        if (
          e.keyPattern?.patientId === 1 &&
          e.keyPattern?.slotId === 1
        ) {
          throw new CatalogError(
            "PATIENT_APPOINTMENT_CONFLICT",
            "Bệnh nhân đã đặt slot này"
          );
        }
      }

      throw e;
    }
  }

  async cancel(actor: BookingActor, c: CancelAppointmentCommand, correlationId: string) {
    const db = this.db(), facilityId = new Types.ObjectId(actor.facilityId);
    return this.connection.transaction(async session => {
      await this.guard(db, session, facilityId);
      const collection = db.collection<StoredAppointment>('appointments');
      const a = await collection.findOne({ _id: new Types.ObjectId(c.appointmentId), facilityId }, { session });
      if (!a || (isPatientActor(actor) && a.patientId.toHexString() !== actor.patientId)) throw new CatalogError('APPOINTMENT_NOT_FOUND', 'Không tìm thấy lịch hẹn trong cơ sở');
      const noShow = c.outcome === 'NO_SHOW';
      if (noShow && isPatientActor(actor)) throw new CatalogError('INVALID_APPOINTMENT_STATE', 'Bệnh nhân không được tự ghi nhận vắng mặt');
      const outcome = noShow ? 'NO_SHOW' : 'CANCELLED';
      const previousActor = noShow ? a.noShowBy : a.cancelledBy;
      const previousReason = noShow ? a.noShowReason : a.cancelReason;
      if (a.status === outcome && previousActor?.toHexString() === actor.accountId && previousReason === c.reason && [a.version, a.version - 1].includes(c.expectedVersion)) return { item: view(a), changed: false };
      if (a.version !== c.expectedVersion) throw new CatalogError('VERSION_CONFLICT', 'Lịch hẹn đã thay đổi; tải chi tiết mới nhất');
      if (!canStaffModifyAppointment(a)) throw new CatalogError('INVALID_APPOINTMENT_STATE', 'Chỉ xử lý lịch CONFIRMED chưa check-in');
      if (a.cancelledAt || a.cancelledBy || a.cancelReason || a.rescheduledToId || a.rescheduledAt || a.rescheduledBy || a.rescheduleReason || a.noShowAt || a.noShowBy || a.noShowReason) throw new CatalogError('APPOINTMENT_DATA_INCONSISTENT', 'Lịch xác nhận có thông tin kết thúc; cần đối soát');
      if (!Number.isInteger(a.version) || a.version < 0 || a.version >= 2147483647) throw new CatalogError('VERSION_LIMIT_REACHED', 'Version lịch hẹn không hợp lệ');
      const now = new Date();
      if (isPatientActor(actor) && !canRescheduleAppointment(a, now)) throw new CatalogError('INVALID_APPOINTMENT_STATE', 'Bệnh nhân chỉ tự hủy trước giờ hẹn; liên hệ lễ tân');
      if (noShow && !canMarkNoShow(a, now, readNoShowGraceMinutes(process.env.S2_APPOINTMENT_NO_SHOW_GRACE_MINUTES))) throw new CatalogError('INVALID_APPOINTMENT_STATE', 'Chưa đến thời điểm ghi nhận bệnh nhân không đến');
      if (await db.collection('visits').findOne({ facilityId, appointmentId: a._id }, { session, projection: { _id: 1 } })) throw new CatalogError('INVALID_APPOINTMENT_STATE', 'Lịch đã liên kết lượt khám; không hủy ở bước này');
      const s = await this.readSlot(db, session, facilityId, a.slotId);
      await this.checkCounter(db, session, s);
      if (!['OPEN', 'FULL'].includes(s.status) || s.reservedCount < 1 || +a.startAt !== +s.startAt || +a.endAt !== +s.endAt || !a.practitionerId.equals(s.practitionerId) || !a.specialtyId.equals(s.specialtyId) || a.mode !== s.mode) throw new CatalogError('SLOT_DATA_INCONSISTENT', 'Dữ liệu slot/lịch hẹn không khớp');
      // NO_SHOW is intentionally a historical capacity-consuming status (existing partial index).
      // No decrement; no new Visit or queue entry. Audit + mutation share the existing guard.
      if (noShow) {
        const patch = { status: 'NO_SHOW' as const, noShowAt: now, noShowBy: new Types.ObjectId(actor.accountId), noShowReason: c.reason, updatedAt: now };
        const updated: StoredAppointment = { ...a, ...patch, version: a.version + 1 };
        await new AppointmentModel(updated).validate();
        const changed = await collection.updateOne({ _id: a._id, facilityId, version: c.expectedVersion, status: 'CONFIRMED', checkedInAt: null }, { $set: patch, $inc: { version: 1 } }, { session });
        if (changed.modifiedCount !== 1) throw new CatalogError('VERSION_CONFLICT', 'Lịch hẹn đã thay đổi');
        await this.audit(db, session, actor, updated, 'APPOINTMENT_NO_SHOW', c.reason, correlationId, now, { beforeVersion: a.version, afterVersion: updated.version, slotVersion: s.version, reservedCount: s.reservedCount });
        return { item: view(updated), changed: true };
      }
      const changed = await collection.updateOne({ _id: a._id, facilityId, version: c.expectedVersion, status: 'CONFIRMED', checkedInAt: null },
        { $set: { status: 'CANCELLED', cancelledAt: now, cancelledBy: new Types.ObjectId(actor.accountId), cancelReason: c.reason, updatedAt: now }, $inc: { version: 1 } }, { session });
      if (changed.modifiedCount !== 1) throw new CatalogError('VERSION_CONFLICT', 'Lịch hẹn đã thay đổi');
      const freed = await db.collection<StoredSlot>('appointment_slots').updateOne({ _id: s._id, facilityId, version: s.version, reservedCount: s.reservedCount, status: s.status },
        { $inc: { reservedCount: -1, version: 1 }, $set: { status: slotAfterRelease(s.startAt, now, s.reservedCount - 1), updatedAt: now } }, { session });
      if (freed.modifiedCount !== 1) throw new CatalogError('SLOT_DATA_INCONSISTENT', 'Slot đã thay đổi khi trả chỗ');
      const updated: StoredAppointment = { ...a, status: 'CANCELLED', cancelledAt: now, cancelledBy: new Types.ObjectId(actor.accountId), cancelReason: c.reason, updatedAt: now, version: a.version + 1 };
      await this.audit(db, session, actor, updated, 'APPOINTMENT_CANCELLED', c.reason, correlationId, now, { beforeVersion: a.version, afterVersion: updated.version, slotVersionBefore: s.version, slotVersionAfter: s.version + 1 });
      return { item: view(updated), changed: true };
    }, { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 5000 });
  }

  private async rescheduleReceipt(actor: BookingActor, c: RescheduleAppointmentCommand, session?: ClientSession): Promise<RescheduleResult | null> {
    const r = await this.db().collection<RescheduleReceipt>('appointment_reschedule_requests').findOne({
      facilityId: new Types.ObjectId(actor.facilityId), actorAccountId: new Types.ObjectId(actor.accountId), idempotencyKey: c.idempotencyKey,
    }, { ...(session ? { session } : {}), maxTimeMS: 2000 });
    if (!r) return null;
    if (isPatientActor(actor) && r.summary.patientId !== actor.patientId) throw new CatalogError('APPOINTMENT_NOT_FOUND', 'Không tìm thấy lịch hẹn');
    if (r.requestHash !== rescheduleHash(c)) throw new CatalogError('IDEMPOTENCY_CONFLICT', 'Key đã dùng cho nội dung đổi lịch khác');
    return { summary: r.summary, replayed: true };
  }
  replayReschedule(actor: BookingActor, c: RescheduleAppointmentCommand) { return this.rescheduleReceipt(actor, c); }

  async reschedule(actor: BookingActor, c: RescheduleAppointmentCommand, patient: BookingPatient, doctor: PractitionerView, correlationId: string): Promise<RescheduleResult> {
    const db = this.db(), facilityId = new Types.ObjectId(actor.facilityId), actorId = new Types.ObjectId(actor.accountId);
    try {
      return await this.connection.transaction(async session => {
        const facility = await this.guard(db, session, facilityId);
        // Một request khác có thể vừa commit sau lần đọc replay ngoài transaction.
        const replay = await this.rescheduleReceipt(actor, c, session);
        if (replay) return replay;
        const collection = db.collection<StoredAppointment>('appointments');
        const original = await collection.findOne({ _id: new Types.ObjectId(c.appointmentId), facilityId }, { session });
        if (!original || (isPatientActor(actor) && original.patientId.toHexString() !== actor.patientId)) throw new CatalogError('APPOINTMENT_NOT_FOUND', 'Không tìm thấy lịch hẹn trong cơ sở');
        if (original.version !== c.expectedVersion) throw new CatalogError('VERSION_CONFLICT', 'Lịch hẹn đã thay đổi; tải chi tiết mới nhất');
        if (!Number.isInteger(original.version) || original.version < 0 || original.version >= 2147483647) throw new CatalogError('VERSION_LIMIT_REACHED', 'Version lịch hẹn không hợp lệ');
        const now = new Date();
        if (!(isPatientActor(actor) ? canRescheduleAppointment(original, now) : canStaffModifyAppointment(original))) throw new CatalogError('INVALID_APPOINTMENT_STATE', 'Chỉ đổi lịch CONFIRMED chưa check-in; bệnh nhân chỉ tự đổi trước giờ hẹn');
        if (original.rescheduledToId || original.rescheduledAt || original.rescheduledBy || original.rescheduleReason || original.cancelledAt || original.cancelledBy || original.cancelReason || original.noShowAt || original.noShowBy || original.noShowReason) throw new CatalogError('APPOINTMENT_DATA_INCONSISTENT', 'Lịch xác nhận đang có thông tin đã hủy/đổi');
        if (original.slotId.toHexString() === c.newSlotId) throw new CatalogError('RESCHEDULE_SAME_SLOT', 'Hãy chọn slot khác với slot hiện tại');
        if (patient.patientId !== original.patientId.toHexString()) throw new CatalogError('PATIENT_NOT_ELIGIBLE', 'Hồ sơ xác minh không khớp với lịch cũ');
        if (await db.collection('visits').findOne({ facilityId, appointmentId: original._id }, { session, projection: { _id: 1 } })) throw new CatalogError('INVALID_APPOINTMENT_STATE', 'Lịch đã liên kết lượt khám; không đổi ở bước này');
        if (await collection.findOne({ facilityId, rescheduledFromId: original._id }, { session, projection: { _id: 1 } })) throw new CatalogError('APPOINTMENT_DATA_INCONSISTENT', 'Lịch cũ đã có lịch kế tiếp; cần đối soát liên kết');

        const source = await this.readSlot(db, session, facilityId, original.slotId);
        const target = await this.readSlot(db, session, facilityId, new Types.ObjectId(c.newSlotId));
        // Đối chiếu cả hai bộ đếm trước khi thay đổi bất kỳ lịch hẹn/slot nào.
        await this.checkCounter(db, session, source);
        await this.checkCounter(db, session, target);
        if (!['OPEN', 'FULL'].includes(source.status) || source.reservedCount < 1 ||
          +original.startAt !== +source.startAt || +original.endAt !== +source.endAt ||
          !original.practitionerId.equals(source.practitionerId) || !original.specialtyId.equals(source.specialtyId) ||
          original.mode !== source.mode) throw new CatalogError('SLOT_DATA_INCONSISTENT', 'Lịch cũ không khớp slot đang giữ chỗ');
        // Chỉ kiểm tra bác sĩ của slot đích: không chặn đổi khỏi bác sĩ cũ đã ngừng hoạt động.
        const departmentId = await this.eligible(db, session, target, facility.timezone, doctor, now);
        const service = await db.collection<ServiceCatalogRecord & { _id: Types.ObjectId }>('service_catalogs').findOne({ _id: original.serviceId, facilityId, status: 'ACTIVE' }, { session });
        if (!service || !(service.specialtyId instanceof Types.ObjectId) || !service.specialtyId.equals(target.specialtyId) ||
          !(service.departmentId instanceof Types.ObjectId) || !service.departmentId.equals(departmentId) || !serviceFitsSlot(service, target)) throw new CatalogError('SERVICE_NOT_BOOKABLE', 'Dịch vụ cũ không còn phù hợp với slot đích');
        await assertPatientAppointmentAvailable(db,facilityId,original.patientId,target.startAt,target.endAt,now,session,original._id);

        const id = new Types.ObjectId();
        const document = new AppointmentModel({
          _id: id, facilityId, appointmentCode: `APT-${id.toHexString().toUpperCase()}`,
          patientId: original.patientId, slotId: target._id, practitionerId: target.practitionerId,
          specialtyId: target.specialtyId, serviceId: original.serviceId,
          startAt: target.startAt, endAt: target.endAt, mode: target.mode, timeZone: facility.timezone,
          status: 'CONFIRMED', source: isPatientActor(actor) ? 'PATIENT' : 'RECEPTIONIST', reason: original.reason,
          patientSnapshot: { patientCode: patient.patientCode, fullName: patient.fullName, version: patient.patientVersion },
          serviceSnapshot: { serviceCode: service.serviceCode, name: service.name, durationMinutes: service.durationMinutes, version: service.version },
          createdBy: actorId, rescheduledFromId: original._id, version: 0, createdAt: now, updatedAt: now,
        });
        await document.validate(); const next = document.toObject();
        const oldUpdate: StoredAppointment = {
          ...original, status: 'RESCHEDULED', rescheduledToId: id,
          rescheduledAt: now, rescheduledBy: actorId, rescheduleReason: c.reason, version: original.version + 1, updatedAt: now
        };
        await new AppointmentModel(oldUpdate).validate();

        const changed = await collection.updateOne({ _id: original._id, facilityId, version: c.expectedVersion, status: 'CONFIRMED', checkedInAt: null, rescheduledToId: null },
          { $set: { status: 'RESCHEDULED', rescheduledToId: id, rescheduledAt: now, rescheduledBy: actorId, rescheduleReason: c.reason, updatedAt: now }, $inc: { version: 1 } }, { session });
        if (changed.modifiedCount !== 1) throw new CatalogError('VERSION_CONFLICT', 'Lịch cũ đã thay đổi');
        const freed = await db.collection<StoredSlot>('appointment_slots').updateOne({ _id: source._id, facilityId, version: source.version, reservedCount: source.reservedCount, status: source.status },
          { $inc: { reservedCount: -1, version: 1 }, $set: { status: slotAfterRelease(source.startAt, now, source.reservedCount - 1), updatedAt: now } }, { session });
        if (freed.modifiedCount !== 1) throw new CatalogError('SLOT_DATA_INCONSISTENT', 'Slot cũ đã thay đổi khi trả chỗ');
        const reserved = await db.collection<StoredSlot>('appointment_slots').updateOne({ _id: target._id, facilityId, version: target.version, reservedCount: target.reservedCount, status: 'OPEN', startAt: { $gt: now } },
          { $inc: { reservedCount: 1, version: 1 }, $set: { status: target.reservedCount + 1 === target.capacity ? 'FULL' : 'OPEN', updatedAt: now } }, { session });
        if (reserved.modifiedCount !== 1) throw new CatalogError('SLOT_NOT_BOOKABLE', 'Slot đích đã thay đổi khi giữ chỗ');
        await collection.insertOne(next, { session });
        const receiptId = new Types.ObjectId();
        const summary: RescheduleSummary = {
          rescheduleId: receiptId.toHexString(), originalAppointmentId: original._id.toHexString(), originalAppointmentCode: original.appointmentCode,
          originalStatusAtReschedule: 'RESCHEDULED', originalVersionAfter: oldUpdate.version,
          newAppointmentId: id.toHexString(), newAppointmentCode: next.appointmentCode, newStatusAtReschedule: 'CONFIRMED',
          patientId: original.patientId.toHexString(), serviceId: original.serviceId.toHexString(), fromSlotId: source._id.toHexString(), toSlotId: target._id.toHexString(),
          startAt: target.startAt.toISOString(), endAt: target.endAt.toISOString(), rescheduledAt: now.toISOString()
        };
        await db.collection<RescheduleReceipt>('appointment_reschedule_requests').insertOne({
          _id: receiptId, facilityId, actorAccountId: actorId,
          originalAppointmentId: original._id, newAppointmentId: id, idempotencyKey: c.idempotencyKey, requestHash: rescheduleHash(c), summary, createdAt: now
        }, { session });
        await this.audit(db, session, actor, oldUpdate, 'APPOINTMENT_RESCHEDULED', c.reason, correlationId, now, {
          rescheduleId: summary.rescheduleId, newAppointmentId: summary.newAppointmentId,
          beforeVersion: original.version, afterVersion: oldUpdate.version, slotVersionBefore: source.version, slotVersionAfter: source.version + 1,
        });
        await this.audit(db, session, actor, next, 'APPOINTMENT_CREATED_FROM_RESCHEDULE', c.reason, correlationId, now, {
          rescheduleId: summary.rescheduleId, originalAppointmentId: summary.originalAppointmentId,
          slotVersionBefore: target.version, slotVersionAfter: target.version + 1, patientVersionObserved: patient.patientVersion, doctorVersionObserved: doctor.staffVersion,
        });
        return { summary, replayed: false };
      }, { readPreference: 'primary', readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, maxCommitTimeMS: 5000 });
    } catch (e: unknown) {
      if (e instanceof mongo.MongoServerError && e.code === 11000) {
        if (e.keyPattern?.idempotencyKey === 1) { const replay = await this.replayReschedule(actor, c); if (replay) return replay; }
        if (e.keyPattern?.rescheduledFromId === 1) throw new CatalogError('VERSION_CONFLICT', 'Lịch cũ đã được đổi; tải lại chi tiết');
        if (e.keyPattern?.patientId === 1 && e.keyPattern?.slotId === 1) throw new CatalogError('PATIENT_APPOINTMENT_CONFLICT', 'Người bệnh đã có lịch ở slot đích');
      }
      throw e;
    }
  }
  private async audit(db: mongo.Db, session: ClientSession, actor: BookingActor, a: StoredAppointment, action: string, reason: string | null, correlationId: string, now: Date, metadata: object) {
    await db.collection('audit_events').insertOne({
      _id: new Types.ObjectId(), facilityId: new Types.ObjectId(actor.facilityId), actorId: new Types.ObjectId(actor.accountId), actorRoleSnapshot: isPatientActor(actor) ? 'PATIENT' : 'STAFF',
      action, targetType: 'APPOINTMENTS', targetId: a._id.toHexString(), outcome: 'SUCCESS', reason, correlationId, occurredAt: now, createdAt: now,
      metadata: { staffId: actor.staffId, ...(isPatientActor(actor) ? { patientId: actor.patientId } : {}), slotId: a.slotId.toHexString(), ...metadata }
    }, { session });
  }
}
