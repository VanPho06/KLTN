
import { createHash } from "node:crypto";
import mongoose from "mongoose";

type MongoDb = NonNullable<typeof mongoose.connection.db>;
type MongoSession = Awaited<ReturnType<typeof mongoose.startSession>>;

type BuildInput = {
  s1: MongoDb;
  s2: MongoDb;
  session: MongoSession;
  facilityId: string;
  serviceDate: string;
};

const TIME_ZONE = "Asia/Ho_Chi_Minh";
const MAX_SLOTS = 2000;

const ACTIVE_APPOINTMENTS = new Set([
  "CONFIRMED",
  "CHECKED_IN",
  "COMPLETED",
  "NO_SHOW",
]);

const INACTIVE_APPOINTMENTS = new Set([
  "CANCELLED",
  "RESCHEDULED",
]);

function str(value: unknown): string {
  return String(value ?? "");
}

function equalId(a: unknown, b: unknown): boolean {
  return str(a) === str(b);
}

function uniqueIds(values: unknown[]) {
  return [...new Set(values.map(str))].map(
    (value) => new mongoose.Types.ObjectId(value)
  );
}

function byId<T extends { _id: unknown }>(
  documents: T[]
): Map<string, T> {
  return new Map(documents.map((doc) => [str(doc._id), doc]));
}

function assert(
  condition: unknown,
  message: string
): asserts condition {
  if (!condition) {
    throw new Error(`AI_SNAPSHOT_INVALID: ${message}`);
  }
}

function dateRange(serviceDate: string) {
  assert(
    /^\d{4}-\d{2}-\d{2}$/.test(serviceDate),
    "Ngày phải có định dạng YYYY-MM-DD"
  );

  const check = new Date(`${serviceDate}T00:00:00Z`);

  assert(
    !Number.isNaN(check.getTime()) &&
    check.toISOString().slice(0, 10) === serviceDate,
    "Ngày không hợp lệ"
  );

  const start = new Date(
    `${serviceDate}T00:00:00+07:00`
  );

  const end = new Date(start.getTime() + 86400000);

  return {
    start,
    end,
    dayOfWeek: check.getUTCDay() || 7,
  };
}

function minutesFromStart(date: Date, start: Date) {
  return (date.getTime() - start.getTime()) / 60000;
}

function ensureNoOverlaps(slots: any[]) {
  for (const resourceField of [
    "practitionerId",
    "roomId",
  ]) {
    const groups = new Map<string, any[]>();

    for (const slot of slots) {
      const key = str(slot[resourceField]);
      const group = groups.get(key) ?? [];

      group.push(slot);
      groups.set(key, group);
    }

    for (const [resourceId, group] of groups) {
      group.sort(
        (a, b) =>
          a.startAt.getTime() - b.startAt.getTime()
      );

      for (let i = 1; i < group.length; i++) {
        assert(
          group[i - 1].endAt.getTime() <=
          group[i].startAt.getTime(),
          `Slot chồng lấn ${resourceField}=${resourceId}`
        );
      }
    }
  }
}

export async function buildOperationalSnapshot(
  input: BuildInput
) {
  const { s1, s2, session, facilityId, serviceDate } = input;

  assert(
    mongoose.isValidObjectId(facilityId),
    "facilityId không hợp lệ"
  );

  const F = new mongoose.Types.ObjectId(facilityId);
  const { start, end, dayOfWeek } = dateRange(serviceDate);

  // 1. Facility.
  const facility = await s2
    .collection("facilities")
    .findOne({ _id: F }, { session });

  assert(facility, "Facility không tồn tại");
  assert(facility.status === "ACTIVE", "Facility không ACTIVE");
  assert(
    facility.timezone === TIME_ZONE,
    "Phiên bản snapshot này chỉ hỗ trợ Asia/Ho_Chi_Minh"
  );

  // 2. Đọc tất cả slot trong ngày.
  const slots = await s2
    .collection("appointment_slots")
    .find(
      {
        facilityId: F,
        startAt: { $gte: start, $lt: end },
      },
      { session }
    )
    .sort({ startAt: 1, _id: 1 })
    .limit(MAX_SLOTS + 1)
    .toArray();

  assert(
    slots.length <= MAX_SLOTS,
    "Số lượng slot vượt giới hạn snapshot"
  );

  // Chưa có slot thì không thể xây lịch.
  assert(slots.length > 0, "Chưa có slot cho ngày này");

  // 3. Tải lịch, bác sĩ, phòng và dịch vụ.

  const schedules = await s2
    .collection("doctor_schedules")
    .find(
      { _id: { $in: uniqueIds(slots.map(s => s.scheduleId)) } },
      { session }
    )
    .toArray();

  const doctors = await s1
    .collection("staff")
    .find(
      { _id: { $in: uniqueIds(slots.map(s => s.practitionerId)) } },
      { session }
    )
    .toArray();

  const rooms = await s2
    .collection("rooms")
    .find(
      { _id: { $in: uniqueIds(slots.map(s => s.roomId)) } },
      { session }
    )
    .toArray();

  const services = await s2
    .collection("service_catalogs")
    .find(
      {
        facilityId: F,
        status: "ACTIVE",
        serviceType: "EXAM",
      },
      { session }
    )
    .toArray();

  const appointments = await s2
    .collection("appointments")
    .find(
      {
        facilityId: F,
        slotId: { $in: slots.map(s => s._id) },
      },
      { session }
    )
    .toArray();


  const scheduleById = byId(schedules);
  const doctorById = byId(doctors);
  const roomById = byId(rooms);
  const serviceById = byId(services);

  // 4. Kiểm tra bệnh nhân của các Appointment có hiệu lực.
  const activeAppointments = appointments.filter(a =>
    ACTIVE_APPOINTMENTS.has(a.status)
  );

  for (const appointment of appointments) {
    assert(
      ACTIVE_APPOINTMENTS.has(appointment.status) ||
      INACTIVE_APPOINTMENTS.has(appointment.status),
      `Trạng thái Appointment không hỗ trợ: ${appointment.status}`
    );
  }

  const patients = await s1
    .collection("patients")
    .find(
      {
        _id: {
          $in: uniqueIds(activeAppointments.map(a => a.patientId)),
        },
      },
      { session }
    )
    .toArray();

  const patientById = byId(patients);

  // 5. Gom lịch hẹn đã đặt theo slot.
  const appointmentsBySlot = new Map<string, any[]>();

  for (const appointment of activeAppointments) {
    const key = str(appointment.slotId);
    const group = appointmentsBySlot.get(key) ?? [];

    group.push(appointment);
    appointmentsBySlot.set(key, group);
  }

  // 6. Tạo dữ liệu chuẩn bị cho bộ tối ưu.
  const availableSlots: Array<{
    slotId: string;
    scheduleId: string;
    doctorId: string;
    roomId: string;
    specialtyId: string;
    startAt: string;
    endAt: string;
    startMinute: number;
    endMinute: number;
    remainingCapacity: number;
    compatibleServiceIds: string[];
    slotVersion: number;
    scheduleVersion: number;
  }> = [];

  const fixedAppointments: Array<{
    appointmentId: string;
    slotId: string;
    doctorId: string;
    roomId: string;
    serviceId: string;
    startAt: string;
    endAt: string;
    status: string;
    appointmentVersion: number;
  }> = [];

  for (const slot of slots) {
    const schedule = scheduleById.get(str(slot.scheduleId));
    const doctor = doctorById.get(str(slot.practitionerId));
    const room = roomById.get(str(slot.roomId));

    assert(schedule, `Thiếu Schedule của slot ${slot._id}`);
    assert(doctor, `Thiếu Staff của slot ${slot._id}`);
    assert(room, `Thiếu Room của slot ${slot._id}`);

    assert(
      equalId(slot.facilityId, F) &&
      equalId(schedule.facilityId, F) &&
      equalId(doctor.facilityId, F) &&
      equalId(room.facilityId, F),
      `Sai Facility tại slot ${slot._id}`
    );

    assert(
      doctor.jobType === "DOCTOR" &&
      doctor.status === "ACTIVE",
      `Bác sĩ không ACTIVE: ${doctor._id}`
    );

    assert(
      Array.isArray(doctor.specialtyIds) &&
      doctor.specialtyIds.some((id: unknown) =>
        equalId(id, slot.specialtyId)
      ),
      `Bác sĩ không thuộc chuyên khoa: ${doctor._id}`
    );

    assert(
      schedule.status === "PUBLISHED" &&
      schedule.timeZone === TIME_ZONE &&
      equalId(schedule.practitionerId, slot.practitionerId) &&
      equalId(schedule.specialtyId, slot.specialtyId) &&
      equalId(schedule.roomId, slot.roomId) &&
      schedule.version === slot.scheduleVersion,
      `Lịch bác sĩ không khớp slot ${slot._id}`
    );

    assert(
      schedule.validFrom instanceof Date &&
      schedule.validTo instanceof Date &&
      schedule.validFrom <= start &&
      schedule.validTo >= start,
      `Schedule không bao phủ ngày ${serviceDate}`
    );

    // Fail-closed: ngoại lệ lịch chưa được ánh xạ trong bản đầu.
    assert(
      Array.isArray(schedule.exceptions) &&
      schedule.exceptions.length === 0,
      `Schedule ${schedule._id} có ngoại lệ chưa được xử lý`
    );

    assert(
      room.status === "ACTIVE" &&
      room.roomType === "CONSULTATION",
      `Phòng khám không khả dụng: ${room._id}`
    );

    assert(
      slot.startAt instanceof Date &&
      slot.endAt instanceof Date &&
      slot.startAt >= start &&
      slot.endAt <= end &&
      slot.endAt > slot.startAt,
      `Thời gian slot không hợp lệ: ${slot._id}`
    );

    const begin = minutesFromStart(slot.startAt, start);
    const finish = minutesFromStart(slot.endAt, start);

    const matchesWorkingHours =
      Array.isArray(schedule.weeklyWindows) &&
      schedule.weeklyWindows.some((window: any) =>
        window.dayOfWeek === dayOfWeek &&
        window.mode === slot.mode &&
        window.startMinute <= begin &&
        window.endMinute >= finish
      );

    assert(
      matchesWorkingHours,
      `Slot ${slot._id} nằm ngoài giờ làm việc`
    );

    assert(
      Number.isInteger(slot.capacity) &&
      slot.capacity > 0 &&
      Number.isInteger(slot.reservedCount) &&
      slot.reservedCount >= 0 &&
      slot.reservedCount <= slot.capacity,
      `Sức chứa slot không hợp lệ: ${slot._id}`
    );

    const bookings = appointmentsBySlot.get(str(slot._id)) ?? [];

    assert(
      bookings.length === slot.reservedCount,
      `reservedCount không khớp Appointment: ${slot._id}`
    );

    for (const appointment of bookings) {
      const service = serviceById.get(str(appointment.serviceId));
      const patient = patientById.get(str(appointment.patientId));

      assert(
        service &&
        patient &&
        patient.status === "ACTIVE" &&
        equalId(patient.facilityId, F),
        `Dịch vụ/bệnh nhân không hợp lệ: ${appointment._id}`
      );

      assert(
        equalId(appointment.practitionerId, slot.practitionerId) &&
        equalId(appointment.specialtyId, slot.specialtyId) &&
        equalId(service.specialtyId, slot.specialtyId) &&
        appointment.startAt instanceof Date &&
        appointment.endAt instanceof Date &&
        appointment.startAt.getTime() === slot.startAt.getTime() &&
        appointment.endAt.getTime() === slot.endAt.getTime(),
        `Appointment không khớp slot: ${appointment._id}`
      );

      fixedAppointments.push({
        appointmentId: str(appointment._id),
        slotId: str(slot._id),
        doctorId: str(slot.practitionerId),
        roomId: str(slot.roomId),
        serviceId: str(appointment.serviceId),
        startAt: appointment.startAt.toISOString(),
        endAt: appointment.endAt.toISOString(),
        status: appointment.status,
        appointmentVersion: appointment.version,
      });
    }

    const remaining = slot.capacity - slot.reservedCount;

    if (slot.status === "FULL") {
      assert(
        remaining === 0,
        `Slot FULL còn sức chứa: ${slot._id}`
      );
      continue;
    }

    // Các trạng thái ngoài OPEN/FULL không được đưa vào lịch mới.
    if (slot.status !== "OPEN") continue;

    assert(
      remaining > 0,
      `Slot OPEN đã hết sức chứa: ${slot._id}`
    );

    const compatibleServices = services.filter(
      service =>
        equalId(service.facilityId, F) &&
        equalId(service.specialtyId, slot.specialtyId) &&
        service.durationMinutes > 0 &&
        service.durationMinutes <= finish - begin
    );

    if (compatibleServices.length === 0) continue;

    availableSlots.push({
      slotId: str(slot._id),
      scheduleId: str(slot.scheduleId),
      doctorId: str(slot.practitionerId),
      roomId: str(slot.roomId),
      specialtyId: str(slot.specialtyId),
      startAt: slot.startAt.toISOString(),
      endAt: slot.endAt.toISOString(),
      startMinute: begin,
      endMinute: finish,
      remainingCapacity: remaining,
      compatibleServiceIds: compatibleServices
        .map(s => str(s._id))
        .sort(),
      slotVersion: slot.version,
      scheduleVersion: schedule.version,
    });
  }

  // Cùng một bác sĩ hoặc phòng không được có hai slot chồng lấn.
  // Kiểm tra trên các slot đang có thể phục vụ.
  ensureNoOverlaps(
    slots.filter(
      slot => slot.status === "OPEN" || slot.status === "FULL"
    )
  );

  availableSlots.sort(
    (a, b) =>
      a.startMinute - b.startMinute ||
      a.slotId.localeCompare(b.slotId)
  );

  fixedAppointments.sort(
    (a, b) =>
      a.startAt.localeCompare(b.startAt) ||
      a.appointmentId.localeCompare(b.appointmentId)
  );

  // Đọc các yêu cầu khám chưa được xếp lịch.
  const rawPendingRequests = await s2
    .collection("ai_schedule_requests")
    .find(
      {
        facilityId: F,
        serviceDate,
        status: "PENDING",
      },
      { session }
    )
    .sort({ _id: 1 })
    .limit(201)
    .toArray();

  assert(
    rawPendingRequests.length <= 200,
    "Số yêu cầu chờ xếp lịch vượt giới hạn"
  );

  const demandPatients = await s1
    .collection("patients")
    .find(
      {
        _id: {
          $in: uniqueIds(
            rawPendingRequests.map(r => r.patientId)
          ),
        },
      },
      { session }
    )
    .toArray();

  const demandPatientById = byId(demandPatients);

  const pendingRequests = rawPendingRequests.map(request => {
    const patient = demandPatientById.get(str(request.patientId));
    const service = serviceById.get(str(request.serviceId));

    assert(
      patient &&
      patient.status === "ACTIVE" &&
      equalId(patient.facilityId, F),
      `Bệnh nhân không hợp lệ: ${request._id}`
    );

    assert(
      service &&
      service.status === "ACTIVE" &&
      service.serviceType === "EXAM",
      `Dịch vụ không hợp lệ: ${request._id}`
    );

    assert(
      Number.isInteger(request.earliestStartMinute) &&
      Number.isInteger(request.latestEndMinute) &&
      request.earliestStartMinute >= 0 &&
      request.latestEndMinute <= 1440 &&
      request.earliestStartMinute < request.latestEndMinute,
      `Khung giờ yêu cầu không hợp lệ: ${request._id}`
    );

    const patientBookings = activeAppointments.filter(
      appointment => equalId(
        appointment.patientId,
        request.patientId
      )
    );

    const candidates = availableSlots.filter(slot => {
      if (!slot.compatibleServiceIds.includes(str(request.serviceId))) {
        return false;
      }

      if (
        slot.startMinute < request.earliestStartMinute ||
        slot.endMinute > request.latestEndMinute
      ) {
        return false;
      }

      const slotStart = new Date(slot.startAt).getTime();
      const slotEnd = new Date(slot.endAt).getTime();

      return patientBookings.every(
        booking =>
          booking.endAt.getTime() <= slotStart ||
          booking.startAt.getTime() >= slotEnd
      );
    });

    return {
      requestId: str(request._id),
      serviceId: str(request.serviceId),
      earliestStartMinute: request.earliestStartMinute as number,
      latestEndMinute: request.latestEndMinute as number,
      candidateSlotIds: candidates.map(s => s.slotId).sort(),
      requestVersion: request.version as number,
    };
  });

  const readyForOptimization =
    pendingRequests.length > 0 &&
    pendingRequests.every(
      request => request.candidateSlotIds.length > 0
    );

  // Hash không chứa generatedAt để cùng nguồn -> cùng hash.
  const sourceMaterial = {
    facilityId,
    serviceDate,
    availableSlots,
    fixedAppointments,
    slots: slots.map(s => ({
      id: str(s._id),
      version: s.version,
      status: s.status,
      reservedCount: s.reservedCount,
      capacity: s.capacity,
    })),
    schedules: schedules.map(s => ({
      id: str(s._id),
      version: s.version,
      status: s.status,
      weeklyWindows: s.weeklyWindows,
      exceptions: s.exceptions,
    })),
    doctors: doctors.map(d => ({
      id: str(d._id),
      version: d.version,
      status: d.status,
      specialtyIds: d.specialtyIds.map(str).sort(),
    })),
    rooms: rooms.map(r => ({
      id: str(r._id),
      version: r.version,
      status: r.status,
    })),
    services: services.map(s => ({
      id: str(s._id),
      version: s.version,
      durationMinutes: s.durationMinutes,
      status: s.status,
    })),
    patients: patients.map(p => ({
      id: str(p._id),
      version: p.version,
      status: p.status,
    })),
    pendingRequests,
    demandPatientVersions: demandPatients
      .map(p => ({
        id: str(p._id),
        version: p.version,
        status: p.status,
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
  for (const key of [
    "schedules",
    "doctors",
    "rooms",
    "services",
    "patients",
  ] as const) {
    sourceMaterial[key].sort((a, b) =>
      a.id.localeCompare(b.id)
    );
  }
  const sourceHash = createHash("sha256")
    .update(JSON.stringify(sourceMaterial))
    .digest("hex");

  return {
    schemaVersion: "shms.ai.operational-snapshot.v1",
    facilityId,
    serviceDate,
    timeZone: TIME_ZONE,
    generatedAt: new Date().toISOString(),
    sourceHash,

    fixedAppointments,
    availableSlots,

    summary: {
      totalSlots: slots.length,
      fixedAppointments: fixedAppointments.length,
      availableSlots: availableSlots.length,
      availableCapacity: availableSlots.reduce(
        (sum, slot) => sum + slot.remainingCapacity,
        0
      ),
      activeDoctors: doctors.length,
      activeRooms: rooms.length,
    },

    // Mốc tiếp theo mới bổ sung nguồn yêu cầu chưa xếp lịch.
    demand: {
      source: "S2_AI_SCHEDULE_REQUESTS",
      pendingRequests,
    },

    readyForOptimization,

    nextRequirement: readyForOptimization
      ? null
      : pendingRequests.length === 0
        ? "NO_PENDING_REQUESTS"
        : "REQUESTS_WITHOUT_ELIGIBLE_SLOTS",
  };
}
