
const mongoUri = db.getMongo().getURI();

if (!/^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:[/?]|$)/i.test(mongoUri)) {
  throw new Error('Chỉ chạy trên MongoDB local');
}

const F = ObjectId('7f528d010000000000000001');
const keepStaffId = ObjectId('7f528d110000000000000001');
const keepAccountId = ObjectId('7f528d100000000000000001');

const s1 = db.getSiblingDB('shms_identity_patient');
const s2 = db.getSiblingDB('shms_access');

// ID cố định: 02=khoa, 03=chuyên khoa, 04=phòng, 05=dịch vụ.
const id = (prefix, n) =>
  ObjectId(`7f528d${prefix}${n.toString(16).padStart(16, '0')}`);

const D = n => id('02', n);
const S = n => id('03', n);
const R = n => id('04', n);
const V = n => id('05', n);

const base = { facilityId: F, status: 'ACTIVE' };

const department = (n, code, name) => ({
  _id: D(n), ...base,
  departmentCode: code, name, description: null
});

const specialty = (n, code, name, dept) => ({
  _id: S(n), ...base,
  specialtyCode: code, name,
  departmentId: D(dept), description: null
});

const room = (n, code, name, dept, type) => ({
  _id: R(n), ...base,
  roomCode: code, name,
  departmentId: D(dept), roomType: type
});

const service = (n, code, name, type, dept, spec, minutes) => ({
  _id: V(n), ...base,
  serviceCode: code, name,
  serviceType: type,
  departmentId: D(dept),
  specialtyId: spec ? S(spec) : null,
  durationMinutes: NumberInt(minutes),
  requiresRoom: true
});

const groups = [
  {
    name: 'departments',
    rows: [
      department(1, 'DEMO-D-COORD', '[DEMO] Bộ phận Điều phối'),
      department(2, 'DEMO-D-NOI', '[DEMO] Khoa Nội'),
      department(3, 'DEMO-D-NHI', '[DEMO] Khoa Nhi'),
      department(4, 'DEMO-D-TMH', '[DEMO] Khoa Tai Mũi Họng'),
      department(5, 'DEMO-D-CLS', '[DEMO] Khoa Cận lâm sàng')
    ]
  },
  {
    name: 'specialties',
    rows: [
      specialty(1, 'DEMO-S-NOI', '[DEMO] Nội tổng quát', 2),
      specialty(2, 'DEMO-S-NHI', '[DEMO] Nhi khoa', 3),
      specialty(3, 'DEMO-S-TMH', '[DEMO] Tai Mũi Họng', 4)
    ]
  },
  {
    name: 'rooms',
    rows: [
      room(1, 'DEMO-R-NOI', '[DEMO] Phòng khám Nội', 2, 'CONSULTATION'),
      room(2, 'DEMO-R-NHI', '[DEMO] Phòng khám Nhi', 3, 'CONSULTATION'),
      room(3, 'DEMO-R-TMH', '[DEMO] Phòng khám Tai Mũi Họng', 4, 'CONSULTATION'),
      room(4, 'DEMO-R-LAB', '[DEMO] Phòng xét nghiệm', 5, 'LAB'),
      room(5, 'DEMO-R-IMG', '[DEMO] Phòng chẩn đoán hình ảnh', 5, 'IMAGING')
    ]
  },
  {
    name: 'service_catalogs',
    rows: [
      service(1, 'DEMO-EXAM-NOI', '[DEMO] Khám Nội tổng quát', 'EXAM', 2, 1, 30),
      service(2, 'DEMO-EXAM-NHI', '[DEMO] Khám Nhi', 'EXAM', 3, 2, 30),
      service(3, 'DEMO-EXAM-TMH', '[DEMO] Khám Tai Mũi Họng', 'EXAM', 4, 3, 30),
      service(4, 'DEMO-LAB-BASIC', '[DEMO] Xét nghiệm cơ bản', 'LAB', 5, null, 20),
      service(5, 'DEMO-IMG-BASIC', '[DEMO] Chẩn đoán hình ảnh cơ bản', 'IMAGING', 5, null, 30)
    ]
  }
];

// Kiểm tra Facility và nhân viên còn lại.
const facility = s2.facilities.findOne({
  _id: F,
  status: 'ACTIVE'
});

if (!facility || s2.facilities.countDocuments({}) !== 1) {
  throw new Error('S2 phải chỉ có một Facility demo ACTIVE');
}

const kept = s1.staff.findOne({
  _id: keepStaffId,
  facilityId: F,
  status: 'ACTIVE'
});

const account = s1.user_accounts.findOne({
  _id: keepAccountId,
  staffId: keepStaffId,
  accountType: 'STAFF',
  status: 'ACTIVE'
});

if (
  !kept ||
  !account ||
  String(kept.userAccountId) !== String(keepAccountId) ||
  String(kept.departmentId) !== String(D(1))
) {
  throw new Error('Nhân viên và tài khoản giữ lại không hợp lệ');
}

if (s1.staff.countDocuments({}) !== 1) {
  throw new Error('S1.staff phải chỉ có một nhân viên');
}

// Đối chiếu dữ liệu, không ghi đè danh mục đã có.
const same = (actual, expected) =>
  Object.entries(expected).every(
    ([key, value]) => String(actual[key]) === String(value)
  );

function inspect(target) {
  const summary = groups.map(group => {
    const collection = target.getCollection(group.name);
    const count = collection.countDocuments({});

    const matched =
      count === group.rows.length &&
      group.rows.every(row => {
        const actual = collection.findOne({
          _id: row._id,
          facilityId: F
        });

        return actual && same(actual, row);
      });

    return {
      collection: group.name,
      count,
      expected: group.rows.length,
      matched
    };
  });

  const empty = summary.every(x => x.count === 0);
  const complete = summary.every(x => x.matched);

  if (!empty && !complete) {
    printjson(summary);
    throw new Error(
      'Danh mục đang có khác bộ seed. Không ghi đè.'
    );
  }

  return { empty, complete, summary };
}

const preflight = inspect(s2);

printjson({
  mode: process.env.SHMS_CATALOG_APPLY === 'YES'
    ? 'APPLY_REQUESTED'
    : 'DRY_RUN',
  facilityId: F,
  summary: preflight.summary
});

if (preflight.complete) {
  print('Dữ liệu đã được seed đầy đủ, không ghi thêm.');
} else if (process.env.SHMS_CATALOG_APPLY !== 'YES') {
  print('DRY-RUN: Không thay đổi database.');
} else {
  if (
    process.env.SHMS_CATALOG_CONFIRM !==
    'SEED-7f528d010000000000000001'
  ) {
    throw new Error('Thiếu xác nhận SHMS_CATALOG_CONFIRM');
  }

  if (!s2.getCollectionNames().includes('audit_events')) {
    throw new Error('Thiếu audit_events: chạy db:indexes S2 trước');
  }

  const session = db.getMongo().startSession();

  try {
    session.startTransaction();
    const tx = session.getDatabase('shms_access');

    if (!inspect(tx).empty) {
      throw new Error('Danh mục đã thay đổi trước khi ghi');
    }

    const now = new Date();

    for (const group of groups) {
      tx.getCollection(group.name).insertMany(
        group.rows.map(row => ({
          ...row,
          version: NumberInt(0),
          createdAt: now,
          updatedAt: now
        }))
      );
    }

    tx.audit_events.insertOne({
      facilityId: F,
      actorId: null,
      actorRoleSnapshot: 'SYSTEM_BOOTSTRAP',
      action: 'S2_CATALOG_DEMO_CREATED',
      targetType: 'FACILITY',
      targetId: String(F),
      outcome: 'SUCCESS',
      reason: 'Bootstrap danh mục S2 cho SHMS demo',
      correlationId: `demo-catalog-${now.getTime()}`,
      occurredAt: now,
      createdAt: now,
      metadata: { fixture: 'shms-demo-v1' }
    });

    session.commitTransaction();
    print('SEED CATALOG S2 THÀNH CÔNG');
  } catch (error) {
    session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }

  printjson(inspect(s2).summary);
}
