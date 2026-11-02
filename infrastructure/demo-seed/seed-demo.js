const { createHash } = require('node:crypto');

const raw = process.env.SHMS_DEMO_FACILITY_ID;
const day = process.env.SHMS_DEMO_DATE || '2026-11-02';

if (
  !/^[0-9a-f]{24}$/i.test(raw || '') ||
  !/^20\d{2}-\d{2}-\d{2}$/.test(day)
) {
  throw new Error('Facility ID hoặc ngày demo không hợp lệ');
}

if (
  !/^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:[/?]|$)/i.test(
    db.getMongo().getURI()
  )
) {
  throw new Error('Chỉ được seed MongoDB local');
}

const F = ObjectId(raw);
const access = db.getSiblingDB('shms_access');
const identity = db.getSiblingDB('shms_identity_patient');

const facility = access.facilities.findOne({
  _id: F,
  status: 'ACTIVE',
});

if (
  !facility ||
  facility.timezone !== 'Asia/Ho_Chi_Minh'
) {
  throw new Error('Facility ACTIVE tại Việt Nam là bắt buộc');
}

const base = new Date(`${day}T00:00:00+07:00`);

if (
  Number.isNaN(base.getTime()) ||
  new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day ||
  base.getTime() <= Date.now()
) {
  throw new Error('Ngày demo phải hợp lệ và trong tương lai');
}

function oid(tag) {
  return ObjectId(
    createHash('sha256')
      .update(`SHMS-DEMO-V1:${raw}:${tag}`)
      .digest('hex')
      .slice(0, 24)
  );
}

const doctors = identity.staff.find({
  facilityId: F,
  jobType: 'DOCTOR',
  status: 'ACTIVE',
  userAccountId: { $type: 'objectId' },
  'specialtyIds.0': { $exists: true },
}).sort({ staffCode: 1 }).limit(3).toArray();

if (!doctors.length) {
  throw new Error(
    'S1 chưa có bác sĩ ACTIVE có tài khoản và chuyên khoa'
  );
}

const now = new Date();

const metadata = {
  facilityId: F,
  createdAt: now,
  updatedAt: now,
  version: 0,
};

const departmentMap = new Map();
const specialtyMap = new Map();
const resources = [];
const slots = [];

for (let i = 0; i < doctors.length; i++) {
  const doctor = doctors[i];

  const departmentId =
    doctor.departmentId || oid('DEPARTMENT-EXAM');

  const specialtyId = doctor.specialtyIds[0];

  if (!departmentMap.has(String(departmentId))) {
    departmentMap.set(String(departmentId), {
      _id: departmentId,
      ...metadata,
      departmentCode: `DEMO-D${departmentMap.size + 1}`,
      name: `[DEMO] Khoa khám ${departmentMap.size + 1}`,
      description: null,
      status: 'ACTIVE',
    });
  }

  if (
    specialtyMap.has(String(specialtyId)) &&
    String(specialtyMap.get(String(specialtyId)).departmentId) !==
      String(departmentId)
  ) {
    throw new Error(
      'S1: cùng chuyên khoa được gán vào hai khoa khác nhau'
    );
  }

  if (!specialtyMap.has(String(specialtyId))) {
    specialtyMap.set(String(specialtyId), {
      _id: specialtyId,
      ...metadata,
      specialtyCode: `DEMO-S${specialtyMap.size + 1}`,
      name: `[DEMO] Chuyên khoa ${specialtyMap.size + 1}`,
      departmentId,
      description: null,
      status: 'ACTIVE',
    });
  }

  const roomId = oid(`ROOM-${i + 1}`);
  const scheduleId = oid(`SCHEDULE-${i + 1}-${day}`);

  const room = {
    _id: roomId,
    ...metadata,
    roomCode: `DEMO-R${i + 1}`,
    name: `[DEMO] Phòng khám ${i + 1}`,
    departmentId,
    roomType: 'CONSULTATION',
    status: 'ACTIVE',
  };

  const schedule = {
    _id: scheduleId,
    ...metadata,
    practitionerId: doctor._id,
    specialtyId,
    roomId,
    validFrom: base,
    validTo: base,
    timeZone: 'Asia/Ho_Chi_Minh',
    weeklyWindows: [{
      dayOfWeek:
        new Date(`${day}T00:00:00Z`).getUTCDay() || 7,
      startMinute: 480,
      endMinute: 720,
      mode: 'IN_PERSON',
    }],
    exceptions: [],
    slotDurationMinutes: 30,
    capacityPerSlot: 1,
    status: 'PUBLISHED',
  };

  resources.push({ doctor, room, schedule });

  // 08:00 - 12:00, mỗi slot 30 phút.
  for (let k = 0; k < 8; k++) {
    const startAt = new Date(
      base.getTime() + (480 + k * 30) * 60000
    );

    slots.push({
      _id: oid(`SLOT-${i + 1}-${day}-${k}`),
      ...metadata,
      scheduleId,
      scheduleVersion: 0,
      practitionerId: doctor._id,
      specialtyId,
      roomId,
      mode: 'IN_PERSON',
      startAt,
      endAt: new Date(startAt.getTime() + 30 * 60000),
      capacity: 1,
      reservedCount: 0,
      status: 'OPEN',
    });
  }
}

// Chỉ seed trên S2 đã làm sạch.
for (const name of [
  'departments',
  'specialties',
  'rooms',
  'service_catalogs',
  'doctor_schedules',
  'appointment_slots',
  'appointments',
  'visits',
  'queue_entries',
]) {
  if (access.getCollection(name).countDocuments({}) !== 0) {
    throw new Error(
      `S2.${name} chưa rỗng, từ chối ghi đè`
    );
  }
}

const labDepartmentId = oid('DEPARTMENT-LAB');

function insert(name, rows) {
  if (rows.length) {
    access.getCollection(name).insertMany(rows);
  }
}

insert('departments', [
  ...departmentMap.values(),
  {
    _id: labDepartmentId,
    ...metadata,
    departmentCode: 'DEMO-LAB',
    name: '[DEMO] Khoa cận lâm sàng',
    description: null,
    status: 'ACTIVE',
  },
]);

insert('specialties', [...specialtyMap.values()]);

insert('rooms', [
  ...resources.map(r => r.room),
  {
    _id: oid('ROOM-LAB'),
    ...metadata,
    roomCode: 'DEMO-LAB',
    name: '[DEMO] Phòng xét nghiệm',
    departmentId: labDepartmentId,
    roomType: 'LAB',
    status: 'ACTIVE',
  },
]);

const services = new Map();

for (const { doctor } of resources) {
  const specialtyId = doctor.specialtyIds[0];

  if (!services.has(String(specialtyId))) {
    services.set(String(specialtyId), {
      _id: oid(`SERVICE-${String(specialtyId)}`),
      ...metadata,
      serviceCode: `DEMO-EXAM-${services.size + 1}`,
      name: `[DEMO] Khám chuyên khoa ${services.size + 1}`,
      serviceType: 'EXAM',
      departmentId:
        doctor.departmentId || oid('DEPARTMENT-EXAM'),
      specialtyId,
      durationMinutes: 30,
      requiresRoom: true,
      status: 'ACTIVE',
    });
  }
}

insert('service_catalogs', [
  ...services.values(),
  {
    _id: oid('SERVICE-LAB'),
    ...metadata,
    serviceCode: 'DEMO-LAB',
    name: '[DEMO] Xét nghiệm cơ bản',
    serviceType: 'LAB',
    departmentId: labDepartmentId,
    specialtyId: null,
    durationMinutes: 20,
    requiresRoom: true,
    status: 'ACTIVE',
  },
]);

insert(
  'doctor_schedules',
  resources.map(r => r.schedule)
);

insert('appointment_slots', slots);

printjson({
  facilityId: raw,
  date: day,
  doctors: resources.map(r => ({
    staffId: String(r.doctor._id),
    roomId: String(r.room._id),
    specialtyId: String(r.doctor.specialtyIds[0]),
  })),
  totalSchedules: resources.length,
  totalSlots: slots.length,
  totalServices: services.size + 1,
});

print('Seed dữ liệu nền S2 hoàn tất.');