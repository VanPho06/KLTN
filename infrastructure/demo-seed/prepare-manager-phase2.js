
const uri = db.getMongo().getURI();

if (
  !/^mongodb:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?]|$)/i.test(uri)
) {
  throw new Error("Chỉ cho phép MongoDB local");
}

const F = ObjectId("7f528d010000000000000001");
const staffId = ObjectId("7f528d110000000000000001");
const accountId = ObjectId("7f528d100000000000000001");
const departmentId = ObjectId("7f528d020000000000000001");

const s1 = db.getSiblingDB("shms_identity_patient");
const s2 = db.getSiblingDB("shms_access");

const staff = s1.staff.findOne({ _id: staffId });
const account = s1.user_accounts.findOne({ _id: accountId });
const department = s2.departments.findOne({
  _id: departmentId,
  facilityId: F,
  status: "ACTIVE"
});

if (!staff || !account || !department) {
  throw new Error("Thiếu nhân viên, tài khoản hoặc khoa Điều phối");
}

if (
  String(staff.facilityId) !== String(F) ||
  String(staff.userAccountId) !== String(accountId) ||
  String(staff.departmentId) !== String(departmentId) ||
  staff.status !== "ACTIVE" ||
  account.accountType !== "STAFF" ||
  account.status !== "ACTIVE" ||
  String(account.staffId) !== String(staffId) ||
  s1.staff.countDocuments({}) !== 1
) {
  throw new Error("Dữ liệu nhân sự không đúng điều kiện an toàn");
}

const now = new Date();

const grants = s1.role_assignments.find({
  accountId,
  facilityId: F,
  status: "ACTIVE",
  "scope.type": "FACILITY",
  "scope.departmentId": null,
  revokedAt: null,
  revokedBy: null,
  effectiveFrom: { $lte: now },
  $or: [
    { effectiveTo: null },
    { effectiveTo: { $gt: now } }
  ]
}).toArray();

const authorizedRole = grants.map(grant =>
  s1.roles.findOne({
    _id: grant.roleId,
    status: "ACTIVE",
    permissionsCode: "iam.staff.create",
    $or: [
      { facilityId: F },
      { facilityId: null }
    ]
  })
).find(Boolean);

if (!authorizedRole) {
  throw new Error("Tài khoản không còn quyền iam.staff.create");
}

printjson({
  currentJobType: staff.jobType,
  targetJobType: "MANAGER",
  accountId,
  departmentId,
  authorizedRole: authorizedRole.roleCode,
  mode: process.env.SHMS_MANAGER_APPLY === "YES"
    ? "APPLY_REQUESTED"
    : "DRY_RUN"
});

if (staff.jobType === "MANAGER") {
  print("Đã là MANAGER, không cần cập nhật");
} else if (staff.jobType !== "DOCTOR") {
  throw new Error("jobType đã thay đổi ngoài dự kiến");
} else if (process.env.SHMS_MANAGER_APPLY !== "YES") {
  print("DRY-RUN: Chưa thay đổi dữ liệu");
} else {
  if (
    process.env.SHMS_MANAGER_CONFIRM !==
    "UPDATE-DEMO-MANAGER-7f528d110000000000000001"
  ) {
    throw new Error("Thiếu xác nhận cập nhật");
  }

  const session = db.getMongo().startSession();

  try {
    session.startTransaction();

    const tx = session.getDatabase("shms_identity_patient");
    const updatedAt = new Date();

    const result = tx.staff.updateOne(
      {
        _id: staffId,
        facilityId: F,
        userAccountId: accountId,
        jobType: "DOCTOR",
        version: staff.version
      },
      {
        $set: {
          jobType: "MANAGER",
          updatedAt
        },
        $inc: {
          version: 1
        }
      }
    );

    if (result.modifiedCount !== 1) {
      throw new Error("Nhân viên đã thay đổi, từ chối cập nhật");
    }

    tx.audit_events.insertOne({
      facilityId: F,
      actorId: accountId,
      actorRoleSnapshot: authorizedRole.roleCode,
      action: "IAM_STAFF_DEMO_JOB_TYPE_CORRECTED",
      targetType: "STAFF",
      targetId: String(staffId),
      outcome: "SUCCESS",
      reason: "Chuẩn hóa chức danh nhân viên demo",
      correlationId: `demo-manager-${updatedAt.getTime()}`,
      occurredAt: updatedAt,
      createdAt: updatedAt,
      metadata: {
        previousJobType: "DOCTOR",
        newJobType: "MANAGER"
      }
    });

    session.commitTransaction();

    print("CẬP NHẬT MANAGER THÀNH CÔNG");
  } catch (error) {
    session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
}

printjson(s1.staff.findOne(
  { _id: staffId },
  {
    staffCode: 1,
    fullName: 1,
    jobType: 1,
    departmentId: 1,
    specialtyIds: 1,
    userAccountId: 1,
    status: 1
  }
));
