// SHMS demo seed - MongoDB Shell (mongosh), S1 + S2
// CHI SU DUNG TREN DB LOCAL / DEVELOPMENT - khong chay tren production.
// Chay: mongosh "mongodb://127.0.0.1:27017" --file seed-shms-appointments-demo.js
// Chon FACILITY_ID dung voi co so cua tai khoan dang nhap Web Staff.

const FACILITY_ID = '7f528d010000000000000001'; // sua neu co so dang nhap khac
const s1 = db.getSiblingDB('shms_identity_patient');
const s2 = db.getSiblingDB('shms_access');
const fid = ObjectId(FACILITY_ID);
const now = new Date();
const integer = n => NumberInt(n);
const eq = (a, b) => String(a) === String(b);
const normalize = s => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/\s+/g, ' ').trim();

function upsertDemo(collection, query, insert) {
  collection.updateOne(query, { $setOnInsert: { ...insert, createdAt: now, updatedAt: now } }, { upsert: true });
  const row = collection.findOne(query);
  if (!row) throw new Error(`Khong seed duoc ${collection.getName()}: ${JSON.stringify(query)}`);
  return row;
}
function requireDemo(ok, message) { if (!ok) throw new Error(message); }
const facility = s2.facilities.findOne({ _id: fid, status: 'ACTIVE' });
requireDemo(facility, `Khong co facility ACTIVE voi ID=${FACILITY_ID} trong shms_access.facilities. Hay sua FACILITY_ID.`);
requireDemo(facility.timezone === 'Asia/Ho_Chi_Minh', 'Script mau chi dung timezone Asia/Ho_Chi_Minh');
print(`\n[SHMS DEMO] Facility: ${facility.name} (${FACILITY_ID})`);

// 1) Danh muc S2: department -> specialty -> rooms -> service.
const dept = upsertDemo(s2.departments, { facilityId: fid, departmentCode: 'KHOA_NOI_DEMO' }, {
  facilityId: fid, departmentCode: 'KHOA_NOI_DEMO', name: '[DEMO] Khoa Nội',
  description: 'Du lieu khoa luan de thu nghiem dat lich', status: 'ACTIVE', version: integer(0),
});
const specialty = upsertDemo(s2.specialties, { facilityId: fid, specialtyCode: 'NOI_TONG_QUAT_DEMO' }, {
  facilityId: fid, specialtyCode: 'NOI_TONG_QUAT_DEMO', name: '[DEMO] Nội tổng quát',
  departmentId: dept._id, description: 'Chuyen khoa demo', status: 'ACTIVE', version: integer(0),
});
requireDemo(eq(specialty.departmentId, dept._id) && specialty.status === 'ACTIVE', 'Chuyen khoa DEMO ton tai nhung sai khoa/trang thai');
const roomCodes = ['P_NOI_DEMO_01', 'P_NOI_DEMO_02'];
const rooms = roomCodes.map((roomCode, i) => {
  const room = upsertDemo(s2.rooms, { facilityId: fid, roomCode }, {
    facilityId: fid, roomCode, name: `[DEMO] Phòng Nội 0${i + 1}`,
    departmentId: dept._id, roomType: 'CONSULTATION', status: 'ACTIVE', version: integer(0),
  });
  requireDemo(room.status === 'ACTIVE' && room.roomType === 'CONSULTATION' && eq(room.departmentId, dept._id), `Phong ${roomCode} sai cau hinh`);
  return room;
});
const service = upsertDemo(s2.service_catalogs, { facilityId: fid, serviceCode: 'KHAM_NOI_DEMO' }, {
  facilityId: fid, serviceCode: 'KHAM_NOI_DEMO', name: '[DEMO] Khám Nội tổng quát',
  serviceType: 'EXAM', departmentId: dept._id, specialtyId: specialty._id,
  durationMinutes: integer(30), requiresRoom: true, status: 'ACTIVE', version: integer(0),
});
requireDemo(service.status === 'ACTIVE' && service.serviceType === 'EXAM' && eq(service.specialtyId, specialty._id) && eq(service.departmentId, dept._id) && service.durationMinutes === 30, 'Dich vu DEMO da ton tai nhung khong tuong thich');

// 2) S1: tao bac si (jobType DOCTOR / ACTIVE / dung facility va specialty).
// Khong tao user_accounts/password: bac si demo chi can cho danh sach va dat lich.
const doctorData = [
  { code: 'BS_DEMO_01', name: 'Nguyễn Minh Anh' },
  { code: 'BS_DEMO_02', name: 'Trần Quốc Bảo' },
];
const doctors = doctorData.map(x => {
  const doctor = upsertDemo(s1.staff, { facilityId: fid, staffCode: x.code }, {
    facilityId: fid, staffCode: x.code, fullName: x.name, normalizedName: normalize(x.name),
    userAccountId: null, departmentId: dept._id, jobType: 'DOCTOR',
    specialtyIds: [specialty._id], licenseNo: null, contact: null,
    status: 'ACTIVE', version: integer(0),
  });
  requireDemo(doctor.jobType === 'DOCTOR' && doctor.status === 'ACTIVE' &&
    Array.isArray(doctor.specialtyIds) && doctor.specialtyIds.some(x => eq(x, specialty._id)),
    `Bac si ${x.code} ton tai nhung khong ACTIVE/DOCTOR/thuoc chuyen khoa`);
  return doctor;
});

// 3) S1: tao benh nhan demo cho chuc nang 'Kiem tra Patient ID'.
const patientData = [
  { code: 'BN_DEMO_001', name: 'Lê Thị Hoa', dob: '1994-04-15', sex: 'FEMALE' },
  { code: 'BN_DEMO_002', name: 'Phạm Văn Huy', dob: '1989-09-22', sex: 'MALE' },
  { code: 'BN_DEMO_003', name: 'Võ Ngọc Mai', dob: '2001-02-18', sex: 'FEMALE' },
  { code: 'BN_DEMO_004', name: 'Đặng Hoàng Long', dob: '1997-12-03', sex: 'MALE' },
];
const patients = patientData.map(x => upsertDemo(s1.patients, { facilityId: fid, patientCode: x.code }, {
  facilityId: fid, patientCode: x.code, fullName: x.name, normalizedFullName: normalize(x.name),
  dateOfBirth: new Date(`${x.dob}T00:00:00.000Z`), sex: x.sex,
  addresses: [], contacts: [], status: 'ACTIVE', mergedIntoId: null, version: integer(0),
}));
patients.forEach(p => requireDemo(p.status === 'ACTIVE' && p.mergedIntoId === null, `Benh nhan ${p.patientCode} khong ACTIVE`));

// Ngay/gio VN (+07:00), khong phu thuoc timezone cua may chay mongosh.
const todayVN = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
const dateAfter = days => {
  const x = new Date(`${todayVN}T00:00:00.000Z`);
  x.setUTCDate(x.getUTCDate() + days);
  return x.toISOString().slice(0, 10);
};
const localTime = (day, hh, mm = 0) => new Date(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00.000+07:00`);
const demoDays = Array.from({ length: 7 }, (_, i) => dateAfter(i + 1));
const scheduleEnd = dateAfter(14);

// 4) S2: lich bac si da PUBLISHED va slots OPEN, moi ngay 08:00-11:00,
// slot 30 phut, 2 cho/slot. Demo seed di thang DB, khong tao audit event.
const schedules = doctors.map((doctor, i) => {
  let schedule = s2.doctor_schedules.findOne({
    facilityId: fid, practitionerId: doctor._id, specialtyId: specialty._id,
    roomId: rooms[i]._id, status: 'PUBLISHED',
    validFrom: { $lte: localTime(demoDays[0], 0) },
    validTo: { $gte: localTime(demoDays[0], 0) },
  });
  if (!schedule) {
    const weeklyWindows = Array.from({ length: 7 }, (_, day) => ({
      dayOfWeek: integer(day + 1), startMinute: integer(480), endMinute: integer(660), mode: 'IN_PERSON',
    }));
    const inserted = s2.doctor_schedules.insertOne({
      facilityId: fid, practitionerId: doctor._id, specialtyId: specialty._id,
      roomId: rooms[i]._id, validFrom: localTime(demoDays[0], 0), validTo: localTime(scheduleEnd, 0),
      timeZone: 'Asia/Ho_Chi_Minh', weeklyWindows, exceptions: [], slotDurationMinutes: integer(30),
      capacityPerSlot: integer(2), status: 'PUBLISHED', version: integer(1),
      createdAt: now, updatedAt: now,
    });
    schedule = s2.doctor_schedules.findOne({ _id: inserted.insertedId });
  }
  requireDemo(schedule.status === 'PUBLISHED' && schedule.capacityPerSlot === 2 && schedule.slotDurationMinutes === 30 &&
    schedule.weeklyWindows.length === 7, `Lich DEMO bac si ${doctor.staffCode} khong dung cau hinh`);
  return schedule;
});
let slotsCreated = 0;
const seededSlots = [];
schedules.forEach((schedule, i) => {
  demoDays.forEach(day => {
    if (localTime(day, 0) > schedule.validTo) return;
    for (let j = 0; j < 6; j++) {
      const hour = 8 + Math.floor(j / 2), minute = j % 2 ? 30 : 0;
      const startAt = localTime(day, hour, minute);
      const endAt = new Date(startAt.getTime() + 30 * 60000);
      const key = { facilityId: fid, practitionerId: doctors[i]._id, startAt, endAt };
      const result = s2.appointment_slots.updateOne(key, { $setOnInsert: {
        facilityId: fid, scheduleId: schedule._id, scheduleVersion: integer(schedule.version),
        practitionerId: doctors[i]._id, specialtyId: specialty._id, roomId: rooms[i]._id,
        mode: 'IN_PERSON', startAt, endAt, capacity: integer(2), reservedCount: integer(0),
        status: 'OPEN', version: integer(0), createdAt: now, updatedAt: now,
      } }, { upsert: true });
      slotsCreated += result.upsertedCount;
      const slot = s2.appointment_slots.findOne(key);
      requireDemo(eq(slot.scheduleId, schedule._id) && slot.scheduleVersion === schedule.version,
        `Slot ${startAt.toISOString()} khong khop schedule; khong ghi de`);
      seededSlots.push(slot);
    }
  });
});

// 5) S2: tao 4 lich hen mau de bang /appointments co du lieu ngay.
// createdBy lay ID tai khoan STAFF co that trong S1, khong tao tham chieu ao.
let appointmentsCreated = 0;
const actorAccount = s1.user_accounts.find({ accountType: 'STAFF', status: 'ACTIVE', staffId: { $type: 'objectId' } }).toArray()
  .find(a => !!s1.staff.findOne({ _id: a.staffId, facilityId: fid, status: 'ACTIVE' }));
if (!actorAccount) {
  print('\n[CANH BAO] Khong tim thay STAFF ACTIVE co userAccountId trong co so nay.');
  print('Da tao bac si, benh nhan, danh muc, schedule va slots; bo qua seed appointments de tranh createdBy ao.');
  print('Hay dung tai khoan nhan vien dang nhap, hoac tao lich bang giao dien sau khi seed.');
} else {
  const bookingSpecs = [
    { patient: 0, doctor: 0, day: 0, slot: 0, cancelled: false },
    { patient: 1, doctor: 1, day: 0, slot: 1, cancelled: false },
    { patient: 2, doctor: 0, day: 1, slot: 2, cancelled: false },
    { patient: 3, doctor: 1, day: 2, slot: 3, cancelled: true },
  ];
  bookingSpecs.forEach(spec => {
    const day = demoDays[spec.day];
    const h = 8 + Math.floor(spec.slot / 2), m = spec.slot % 2 ? 30 : 0;
    const target = s2.appointment_slots.findOne({ facilityId: fid, practitionerId: doctors[spec.doctor]._id, startAt: localTime(day, h, m) });
    if (!target) return;
    const patient = patients[spec.patient];
    const existing = s2.appointments.findOne({ facilityId: fid, patientId: patient._id, slotId: target._id });
    if (existing) return;
    const aId = new ObjectId();
    const status = spec.cancelled ? 'CANCELLED' : 'CONFIRMED';
    s2.appointments.insertOne({
      _id: aId, facilityId: fid, appointmentCode: `APT-${aId.toHexString().toUpperCase()}`,
      patientId: patient._id, slotId: target._id, practitionerId: target.practitionerId,
      specialtyId: target.specialtyId, serviceId: service._id,
      startAt: target.startAt, endAt: target.endAt, mode: 'IN_PERSON', timeZone: 'Asia/Ho_Chi_Minh',
      status, source: 'RECEPTIONIST', reason: 'Khám sức khỏe demo phục vụ khóa luận',
      patientSnapshot: { patientCode: patient.patientCode, fullName: patient.fullName, version: integer(patient.version) },
      serviceSnapshot: { serviceCode: service.serviceCode, name: service.name, durationMinutes: integer(service.durationMinutes), version: integer(service.version) },
      createdBy: actorAccount._id, cancelledBy: spec.cancelled ? actorAccount._id : null,
      cancelledAt: spec.cancelled ? now : null, cancelReason: spec.cancelled ? 'Bệnh nhân bận việc (demo)' : null,
      checkedInAt: null, rescheduledFromId: null, rescheduledToId: null,
      rescheduledAt: null, rescheduleReason: null, rescheduledBy: null,
      version: integer(spec.cancelled ? 1 : 0), createdAt: now, updatedAt: now,
    });
    appointmentsCreated++;
  });
}

// Doi soat bo dem chi tren slots DEMO; chi dong bo OPEN/FULL, khong mo lai BLOCKED/CLOSED.
let countersFixed = 0;
seededSlots.forEach(seed => {
  const slot = s2.appointment_slots.findOne({ _id: seed._id });
  if (!['OPEN', 'FULL'].includes(slot.status)) return;
  const reservedCount = s2.appointments.countDocuments({
    facilityId: fid, slotId: slot._id, status: { $in: ['CONFIRMED', 'CHECKED_IN', 'COMPLETED', 'NO_SHOW'] },
  });
  requireDemo(reservedCount <= slot.capacity, `Vuot capacity slot ${slot._id}`);
  const status = reservedCount === slot.capacity ? 'FULL' : 'OPEN';
  if (slot.reservedCount !== reservedCount || slot.status !== status) {
    s2.appointment_slots.updateOne({ _id: slot._id, version: slot.version }, {
      $set: { reservedCount: integer(reservedCount), status, updatedAt: new Date() }, $inc: { version: integer(1) },
    });
    countersFixed++;
  }
});

print('\n======== KET QUA SEED SHMS ========');
print(`Facility: ${facility.name} (${fid})`);
print(`Khoa: ${dept.name} | Chuyen khoa: ${specialty.name} | Dich vu: ${service.name}`);
doctors.forEach((d, i) => print(`Bac si ${i + 1}: ${d.fullName} | ID: ${d._id}`));
patients.forEach(p => print(`Patient ID: ${p._id} | ${p.patientCode} | ${p.fullName}`));
print(`Khoang ngay co slot: ${demoDays[0]} -> ${demoDays[6]}`);
print(`Slots moi: ${slotsCreated} | Lich hen moi: ${appointmentsCreated} | Slot counters duoc cap nhat: ${countersFixed}`);
print(`Tong slot cua 2 bac si: ${s2.appointment_slots.countDocuments({ facilityId: fid, practitionerId: { $in: doctors.map(x => x._id) }, startAt: { $gte: localTime(demoDays[0], 0) } })}`);
print(`Tong lich hen lien quan benh nhan demo: ${s2.appointments.countDocuments({ facilityId: fid, patientId: { $in: patients.map(x => x._id) } })}`);
print('Mo /appointments, chon khoang ngay phu hop va refresh.');