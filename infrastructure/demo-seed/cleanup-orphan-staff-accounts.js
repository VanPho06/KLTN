
const keepStaffId = ObjectId("7f528d110000000000000001");
const keepAccountId = ObjectId("7f528d100000000000000001");
const facilityId = ObjectId("7f528d010000000000000001");

const expectedOrphans = 12;
const uri = db.getMongo().getURI();

if (
  !/^mongodb:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?]|$)/i.test(uri)
) {
  throw new Error("Chỉ chạy trên MongoDB local");
}

function inspect(s1) {
  const staff = s1.staff.find(
    {},
    { _id: 1, userAccountId: 1 }
  ).toArray();

  if (
    staff.length !== 1 ||
    String(staff[0]._id) !== String(keepStaffId) ||
    String(staff[0].userAccountId) !== String(keepAccountId)
  ) {
    throw new Error("Staff được giữ không đúng dự kiến");
  }

  const retained = s1.user_accounts.findOne({
    _id: keepAccountId,
    accountType: "STAFF",
    staffId: keepStaffId,
    status: "ACTIVE"
  });

  if (!retained) {
    throw new Error("Tài khoản giữ lại không còn hợp lệ");
  }

  const orphanAccounts = s1.user_accounts.find({
    accountType: "STAFF",
    _id: { $ne: keepAccountId }
  }, {
    _id: 1,
    staffId: 1,
    status: 1,
    tokenVersion: 1
  }).toArray();

  if (orphanAccounts.length !== expectedOrphans) {
    throw new Error("Số tài khoản cần dọn đã thay đổi");
  }

  if (orphanAccounts.some(a =>
    a.staffId && String(a.staffId) === String(keepStaffId)
  )) {
    throw new Error("Tài khoản khác đang dùng staff cần giữ");
  }

  const now = new Date();

  const grants = s1.role_assignments.find({
    accountId: keepAccountId,
    facilityId,
    status: "ACTIVE"
  }).toArray();

  const canCreateStaff = grants.some(g => {
    const role = s1.roles.findOne({
      _id: g.roleId,
      status: "ACTIVE"
    });

    return role &&
      (!role.facilityId ||
        String(role.facilityId) === String(facilityId)) &&
      Array.isArray(role.permissionsCode) &&
      role.permissionsCode.includes("iam.staff.create") &&
      g.scope?.type === "FACILITY" &&
      g.scope.departmentId == null &&
      g.revokedAt == null &&
      g.revokedBy == null &&
      g.effectiveFrom instanceof Date &&
      g.effectiveFrom <= now &&
      (g.effectiveTo == null || g.effectiveTo > now);
  });

  const ids = orphanAccounts.map(a => a._id);

  const activeGrants = s1.role_assignments.find({
    accountId: { $in: ids },
    status: "ACTIVE"
  }).toArray();

  const unrevokedSessions =
    s1.getCollection("refresh-sessions").countDocuments({
      accountId: { $in: ids },
      revokedAt: null
    });

  return {
    orphanAccounts,
    ids,
    activeGrants,
    canCreateStaff,
    unrevokedSessions
  };
}

const s1 = db.getSiblingDB("shms_identity_patient");
const preview = inspect(s1);

printjson({
  mode: process.env.SHMS_ORPHAN_APPLY === "YES"
    ? "APPLY_REQUESTED"
    : "DRY_RUN",
  preservedStaffId: keepStaffId,
  preservedAccountId: keepAccountId,
  preservedAccountCanCreateStaff: preview.canCreateStaff,
  orphanAccounts: preview.orphanAccounts,
  activeGrantsToExpire: preview.activeGrants.length,
  unrevokedSessionsToRevoke: preview.unrevokedSessions
});

if (process.env.SHMS_ORPHAN_APPLY !== "YES") {
  print("DRY-RUN: Chưa thay đổi dữ liệu.");
} else {
  if (
    process.env.SHMS_ORPHAN_BACKUP_DONE !== "YES" ||
    process.env.SHMS_ORPHAN_CONFIRM !==
      "DISABLE-12-ORPHAN-STAFF-ACCOUNTS"
  ) {
    throw new Error("Thiếu xác nhận backup hoặc cleanup");
  }

  if (!preview.canCreateStaff) {
    throw new Error(
      "Tài khoản giữ lại chưa có quyền iam.staff.create"
    );
  }

  const session = db.getMongo().startSession();

  try {
    session.startTransaction();

    const txDb = session.getDatabase("shms_identity_patient");
    const current = inspect(txDb);

    if (!current.canCreateStaff) {
      throw new Error("Quyền tạo staff đã thay đổi");
    }

    const oldIds = preview.ids.map(String).sort().join(",");
    const newIds = current.ids.map(String).sort().join(",");

    if (oldIds !== newIds) {
      throw new Error("Danh sách tài khoản đã thay đổi");
    }

    const now = new Date();

    for (const grant of current.activeGrants) {
      if (
        !(grant.effectiveFrom instanceof Date) ||
        grant.effectiveFrom >= now ||
        grant.revokedAt != null ||
        grant.revokedBy != null
      ) {
        throw new Error(
          `Không thể kết thúc assignment ${grant._id} an toàn`
        );
      }

      const effectiveTo =
        grant.effectiveTo instanceof Date &&
        grant.effectiveTo < now
          ? grant.effectiveTo
          : now;

      const result = txDb.role_assignments.updateOne(
        {
          _id: grant._id,
          status: "ACTIVE"
        },
        {
          $set: {
            status: "EXPIRED",
            effectiveTo,
            updatedAt: now
          },
          $inc: { version: 1 }
        }
      );

      if (result.modifiedCount !== 1) {
        throw new Error("Không cập nhật được assignment");
      }
    }

    const accounts = txDb.user_accounts.updateMany(
      {
        _id: { $in: current.ids },
        accountType: "STAFF"
      },
      {
        $set: {
          status: "DISABLED",
          updatedAt: now
        },
        $inc: {
          tokenVersion: 1,
          version: 1
        }
      }
    );

    if (accounts.matchedCount !== expectedOrphans) {
      throw new Error("Số tài khoản cập nhật không đúng");
    }

    const sessions = txDb
      .getCollection("refresh-sessions")
      .updateMany(
        {
          accountId: { $in: current.ids },
          revokedAt: null
        },
        {
          $set: {
            revokedAt: now,
            revokeReason: "ORPHAN_STAFF_DEMO_CLEANUP",
            updatedAt: now
          },
          $inc: { version: 1 }
        }
      );

    session.commitTransaction();

    printjson({
      disabledAccounts: accounts.modifiedCount,
      expiredAssignments: current.activeGrants.length,
      revokedSessions: sessions.modifiedCount
    });

    print("CLEANUP HOÀN TẤT");
  } catch (error) {
    session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
}
