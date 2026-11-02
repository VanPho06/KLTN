// Chạy bằng mongosh.
// Mặc định DRY-RUN, chỉ dành cho MongoDB local.

const facilityRaw = process.env.SHMS_DEMO_FACILITY_ID;

if (!/^[0-9a-f]{24}$/i.test(facilityRaw || '')) {
  throw new Error('Thiếu SHMS_DEMO_FACILITY_ID');
}

const facilityId = ObjectId(facilityRaw);
const uri = db.getMongo().getURI();

if (
  !/^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:[/?]|$)/i.test(uri)
) {
  throw new Error('Chỉ cho phép MongoDB local');
}

const access = db.getSiblingDB('shms_access');
const clinical = db.getSiblingDB('shms_clinical');

const preserved = ['facilities'];

const accessWipe = [
  'departments',
  'specialties',
  'rooms',
  'service_catalogs',
  'doctor_schedules',
  'appointment_slots',
  'appointments',
  'visits',
  'queue_entries',
  'queue_events',
  'queue_counters',
  'queue_operation_requests',
  'appointment_booking_requests',
  'appointment_reschedule_requests',
  'appointment_checkin_requests',
  'slot_generation_requests',
  'catalog_write_guards',
  'audit_events',
  'inbox_events',
  'ai_research_scenarios',
];

const clinicalWipe = [
  'clinical_records',
  'clinical_record_versions',
  'clinical_draft_save_requests',
  'clinical_sign_requests',
  'clinical_amendment_requests',
  'clinical_diagnosis_requests',
  'clinical_observations',
  'clinical_observation_requests',
  'patient_alerts',
  'patient_alert_sets',
  'patient_alert_revisions',
  'patient_alert_requests',
  'prescriptions',
  'prescription_draft_requests',
  'prescription_sign_requests',
  'prescription_revoke_requests',
  'prescription_replacement_requests',
  'diagnostic_order_drafts',
  'diagnostic_order_draft_requests',
  'diagnostic_orders',
  'diagnostic_order_issue_requests',
  'nursing_intakes',
  'nursing_intake_requests',
  'audit_events',
  'outbox_events',
];

// Chỉ chấp nhận một Facility trong database S2.
const facilities = access.facilities.find({}).toArray();

if (
  facilities.length !== 1 ||
  String(facilities[0]._id) !== String(facilityId)
) {
  throw new Error(
    'Reset bị từ chối: shms_access phải chỉ có một Facility demo'
  );
}

if (facilities[0].status !== 'ACTIVE') {
  throw new Error('Facility phải ACTIVE');
}

function inspect(database, names, skip = []) {
  const present = database.getCollectionNames()
    .filter(name => !name.startsWith('system.'));

  const allowed = new Set([...names, ...skip]);

  for (const name of present) {
    if (
      !allowed.has(name) &&
      database.getCollection(name).countDocuments({}) > 0
    ) {
      throw new Error(
        `Collection chưa được kiểm kê: ${database.getName()}.${name}`
      );
    }
  }

  return names
    .filter(name => present.includes(name))
    .map(name => ({
      collection: name,
      count: database.getCollection(name).countDocuments({}),
    }));
}

const beforeAccess = inspect(access, accessWipe, preserved);
const beforeClinical = inspect(clinical, clinicalWipe);

printjson({
  mode: process.env.SHMS_DEMO_APPLY === 'YES'
    ? 'APPLY_REQUESTED'
    : 'DRY_RUN',
  facilityId: String(facilityId),
  access: beforeAccess,
  clinical: beforeClinical,
  preserved,
});

if (process.env.SHMS_DEMO_APPLY !== 'YES') {
  print('DRY-RUN: Không có dữ liệu nào bị xóa.');
} else {
  if (
    process.env.SHMS_DEMO_BACKUP_DONE !== 'YES' ||
    process.env.SHMS_DEMO_CONFIRM !==
      `RESET-${facilityRaw.toLowerCase()}`
  ) {
    throw new Error(
      'Chưa xác nhận backup và mã RESET-<facilityId>'
    );
  }

  // Phải dừng tất cả service/worker đang ghi trước khi chạy.
  for (const name of clinicalWipe) {
    if (beforeClinical.some(x => x.collection === name)) {
      clinical.getCollection(name).deleteMany({});
    }
  }

  for (const name of accessWipe) {
    if (beforeAccess.some(x => x.collection === name)) {
      access.getCollection(name).deleteMany({});
    }
  }

  const after = [
    ...inspect(access, accessWipe, preserved),
    ...inspect(clinical, clinicalWipe),
  ];

  if (after.some(x => x.count !== 0)) {
    throw new Error('Reset chưa hoàn tất, cần đối soát');
  }

  print('RESET HOÀN TẤT.');
  print('Đã giữ Facility và MongoDB indexes.');
  print('Không xóa tài khoản/nhân viên S1.');
}