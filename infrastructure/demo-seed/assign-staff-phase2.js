
/**
 * SHMS - DEMO SEED PHASE 2
 * Phân công khoa và chuyên khoa cho nhân viên S1.
 *
 * Chỉ sử dụng trên MongoDB local/test.
 * Yêu cầu tạo đủ 5 nhân viên trước bằng POST /auth/staff.
 *
 * Mặc định: DRY-RUN.
 */

const { randomUUID } = require("node:crypto");

// ======================================================
// 1. KIỂM TRA MÔI TRƯỜNG
// ======================================================

const uri = db.getMongo().getURI();

if (
  !/^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:[/?]|$)/i.test(uri)
) {
  throw new Error("Chỉ hỗ trợ MongoDB local");
}

// ======================================================
// 2. CẤU HÌNH FACILITY VÀ MANAGER
// ======================================================

const F = ObjectId("7f528d010000000000000001");

const MANAGER = ObjectId(
  "7f528d110000000000000001"
);

const MANAGER_ACCOUNT = ObjectId(
  "7f528d100000000000000001"
);

const s1 = db.getSiblingDB("shms_identity_patient");
const s2 = db.getSiblingDB("shms_access");

// ID giống bộ seed danh mục phase 1.
const oid = suffix => ObjectId("7f528d" + suffix);

const D = n =>
  oid("02" + n.toString(16).padStart(16, "0"));

const S = n =>
  oid("03" + n.toString(16).padStart(16, "0"));

// ======================================================
// 3. DANH SÁCH PHÂN CÔNG NHÂN VIÊN
// ======================================================

const plan = [
  {
    code: "BS-NOI-001",
    jobType: "DOCTOR",
    departmentId: D(2),
    specialtyIds: [S(1)]
  },
  {
    code: "BS-NHI-001",
    jobType: "DOCTOR",
    departmentId: D(3),
    specialtyIds: [S(2)]
  },
  {
    code: "BS-TMH-001",
    jobType: "DOCTOR",
    departmentId: D(4),
    specialtyIds: [S(3)]
  },
  {
    code: "DD-NOI-001",
    jobType: "NURSE",
    departmentId: D(2),
    specialtyIds: []
  },
  {
    code: "LT-001",
    jobType: "RECEPTIONIST",
    departmentId: D(1),
    specialtyIds: []
  }
];

// ======================================================
// 4. KIỂM TRA ĐIỀU KIỆN PHÂN CÔNG
// ======================================================

function assertPlan(identityDb, accessDb) {

  // Kiểm tra Manager được giữ lại.
  const manager = identityDb.staff.findOne({
    _id: MANAGER,
    facilityId: F,
    userAccountId: MANAGER_ACCOUNT,
    jobType: "MANAGER",
    status: "ACTIVE"
  });

  const managerAccount =
    identityDb.user_accounts.findOne({
      _id: MANAGER_ACCOUNT,
      staffId: MANAGER,
      accountType: "STAFF",
      status: "ACTIVE"
    });

  if (!manager || !managerAccount) {
    throw new Error(
      "Tài khoản MANAGER không còn hợp lệ"
    );
  }

  // Kiểm tra Facility.
  const facility = accessDb.facilities.findOne({
    _id: F,
    status: "ACTIVE"
  });

  if (!facility) {
    throw new Error("Facility không ACTIVE");
  }

  const checked = [];

  for (const item of plan) {

    // Tìm nhân viên theo mã.
    const staff = identityDb.staff.findOne({
      facilityId: F,
      staffCode: item.code
    });

    if (!staff) {
      throw new Error(
        `Chưa tạo nhân viên ${item.code} bằng API S1`
      );
    }

    // Kiểm tra chức danh và trạng thái.
    if (
      staff.jobType !== item.jobType ||
      staff.status !== "ACTIVE"
    ) {
      throw new Error(
        `${item.code}: jobType/status không hợp lệ`
      );
    }

    // Kiểm tra tài khoản.
    if (!staff.userAccountId) {
      throw new Error(
        `${item.code}: thiếu userAccountId`
      );
    }

    const account =
      identityDb.user_accounts.findOne({
        _id: staff.userAccountId,
        staffId: staff._id,
        accountType: "STAFF",
        status: { $in: ["ACTIVE", "PENDING"] }
      });

    if (!account) {
      throw new Error(
        `${item.code}: liên kết tài khoản không hợp lệ`
      );
    }

    // Kiểm tra khoa trong S2.
    const department =
      accessDb.departments.findOne({
        _id: item.departmentId,
        facilityId: F,
        status: "ACTIVE"
      });

    if (!department) {
      throw new Error(
        `${item.code}: khoa không tồn tại hoặc không ACTIVE`
      );
    }

    // Kiểm tra chuyên khoa thuộc đúng khoa.
    for (const specialtyId of item.specialtyIds) {

      const specialty =
        accessDb.specialties.findOne({
          _id: specialtyId,
          facilityId: F,
          departmentId: item.departmentId,
          status: "ACTIVE"
        });

      if (!specialty) {
        throw new Error(
          `${item.code}: chuyên khoa không hợp lệ`
        );
      }
    }

    // ==================================================
    // 5. KIỂM TRA PHÂN CÔNG HIỆN TẠI
    // ==================================================

    const currentDepartment =
      staff.departmentId?.toString() ?? null;

    const expectedDepartment =
      item.departmentId.toString();

    const currentSpecialties =
      Array.isArray(staff.specialtyIds)
        ? staff.specialtyIds
            .map(id => id.toString())
            .sort()
        : null;

    const expectedSpecialties =
      item.specialtyIds
        .map(id => id.toString())
        .sort();

    if (!currentSpecialties) {
      throw new Error(
        `${item.code}: specialtyIds sai định dạng`
      );
    }

    // Đã được phân công đúng.
    const already =
      currentDepartment === expectedDepartment &&
      JSON.stringify(currentSpecialties) ===
        JSON.stringify(expectedSpecialties);

    // Chưa được phân công.
    const unassigned =
      currentDepartment === null &&
      currentSpecialties.length === 0;

    if (!already && !unassigned) {
      throw new Error(
        `${item.code}: đã có phân công khác, từ chối ghi đè`
      );
    }

    if (
      !Number.isInteger(staff.version) ||
      staff.version < 0
    ) {
      throw new Error(
        `${item.code}: version không hợp lệ`
      );
    }

    checked.push({
      item,
      staff,
      accountStatus: account.status,
      already
    });
  }

  return checked;
}

// ======================================================
// 6. CHẠY KIỂM TRA BAN ĐẦU
// ======================================================

const checked = assertPlan(s1, s2);

printjson({
  mode:
    process.env.SHMS_ASSIGN_APPLY === "YES"
      ? "APPLY_REQUESTED"
      : "DRY_RUN",

  facilityId: F,

  assignments: checked.map(row => ({
    staffCode: row.item.code,
    staffId: row.staff._id,
    accountStatus: row.accountStatus,
    departmentId: row.item.departmentId,
    specialtyIds: row.item.specialtyIds,
    state: row.already
      ? "ALREADY_ASSIGNED"
      : "TO_ASSIGN"
  }))
});

// ======================================================
// 7. XỬ LÝ DRY-RUN / APPLY
// ======================================================

if (checked.every(row => row.already)) {

  print(
    "TẤT CẢ PHÂN CÔNG ĐÃ ĐÚNG, KHÔNG GHI THÊM"
  );

} else if (
  process.env.SHMS_ASSIGN_APPLY !== "YES"
) {

  print("DRY-RUN: Chưa thay đổi dữ liệu");

} else {

  // ====================================================
  // 8. KIỂM TRA XÁC NHẬN TRƯỚC KHI GHI
  // ====================================================

  if (
    process.env.SHMS_ASSIGN_CONFIRM !==
      "ASSIGN-5-STAFF-7f528d010000000000000001" ||
    process.env.SHMS_ASSIGN_BACKUP_DONE !== "YES"
  ) {
    throw new Error(
      "Thiếu xác nhận và backup trước khi phân công"
    );
  }

  // ====================================================
  // 9. THỰC HIỆN TRANSACTION
  // ====================================================

  const session = db.getMongo().startSession();

  try {

    session.startTransaction();

    const txS1 =
      session.getDatabase("shms_identity_patient");

    const txS2 =
      session.getDatabase("shms_access");

    // Kiểm tra lại bên trong transaction.
    const current = assertPlan(txS1, txS2);

    const now = new Date();

    let updated = 0;

    for (const row of current) {

      if (row.already) {
        continue;
      }

      // Cập nhật khoa và chuyên khoa.
      const result = txS1.staff.updateOne(
        {
          _id: row.staff._id,
          facilityId: F,
          staffCode: row.item.code,
          jobType: row.item.jobType,
          version: row.staff.version,
          departmentId: null,
          specialtyIds: { $size: 0 }
        },
        {
          $set: {
            departmentId: row.item.departmentId,
            specialtyIds: row.item.specialtyIds,
            updatedAt: now
          },
          $inc: {
            version: 1
          }
        }
      );

      if (result.modifiedCount !== 1) {
        throw new Error(
          `Ghi phân công thất bại: ${row.item.code}`
        );
      }

      updated++;

      // Ghi sự kiện audit cho dữ liệu demo.
      txS1.audit_events.insertOne({
        facilityId: F,
        actorId: null,
        actorRoleSnapshot: "SYSTEM_DEMO_BOOTSTRAP",
        action:
          "IAM_STAFF_ASSIGNMENT_DEMO_BOOTSTRAPPED",
        targetType: "STAFF",
        targetId: String(row.staff._id),
        outcome: "SUCCESS",
        reason:
          "Gắn khoa và chuyên khoa theo danh mục S2",
        correlationId: randomUUID(),
        occurredAt: now,
        createdAt: now,
        metadata: {
          staffCode: row.item.code,
          departmentId:
            String(row.item.departmentId),
          specialtyIds:
            row.item.specialtyIds.map(String),
          mode: "LOCAL_DEMO_BOOTSTRAP"
        }
      });
    }

    session.commitTransaction();

    print(
      `PHÂN CÔNG THÀNH CÔNG: ${updated} NHÂN VIÊN`
    );

  } catch (error) {

    session.abortTransaction();
    throw error;

  } finally {

    session.endSession();

  }

  // ====================================================
  // 10. VERIFY SAU KHI CẬP NHẬT
  // ====================================================

  const finalRows = assertPlan(s1, s2);

  if (!finalRows.every(row => row.already)) {
    throw new Error(
      "Đối soát sau ghi thất bại"
    );
  }

  print(
    "VERIFY PASSED: Cả 5 nhân viên đã liên kết khoa/chuyên khoa hợp lệ"
  );
}
