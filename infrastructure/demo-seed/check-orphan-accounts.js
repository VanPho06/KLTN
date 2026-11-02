const s1 = db.getSiblingDB("shms_identity_patient");

const keepId = ObjectId("7f528d110000000000000001");

const staff = s1.staff.find(
  {},
  { _id: 1, staffCode: 1, userAccountId: 1 }
).toArray();

const staffIds = new Set(
  staff.map(x => String(x._id))
);

const accounts = s1.user_accounts.find(
  { accountType: "STAFF" },
  {
    _id: 1,
    staffId: 1,
    status: 1,
    tokenVersion: 1
  }
).toArray();

const orphanAccounts = accounts.filter(account =>
  !account.staffId ||
  !staffIds.has(String(account.staffId))
);

const orphanIds = orphanAccounts.map(a => a._id);

const activeAssignments = s1.role_assignments.find({
  accountId: { $in: orphanIds },
  status: "ACTIVE"
}, {
  _id: 1,
  accountId: 1,
  roleId: 1,
  facilityId: 1,
  status: 1
}).toArray();

const historicalActorReferences =
  s1.role_assignments.find({
    $or: [
      { assignedBy: { $nin: [...staff.map(s => s._id)] } },
      {
        revokedBy: {
          $ne: null,
          $nin: [...staff.map(s => s._id)]
        }
      }
    ]
  }, {
    _id: 1,
    assignedBy: 1,
    revokedBy: 1,
    status: 1
  }).toArray();

const retainedStaff = s1.staff.findOne({ _id: keepId });

const retainedAccount = retainedStaff?.userAccountId
  ? s1.user_accounts.findOne(
      { _id: retainedStaff.userAccountId },
      {
        _id: 1,
        staffId: 1,
        accountType: 1,
        status: 1
      }
    )
  : null;

printjson({
  totalStaff: staff.length,
  retainedStaffId: retainedStaff?._id ?? null,
  retainedAccount,
  retainedAccountLinkValid: Boolean(
    retainedAccount &&
    String(retainedAccount.staffId) === String(keepId)
  ),
  totalStaffAccounts: accounts.length,
  orphanAccounts,
  activeAssignmentsOfOrphans: activeAssignments,
  historicalActorReferences,
  orphanActiveSessions:
    s1.getCollection("refresh-sessions").countDocuments({
      accountId: { $in: orphanIds },
      revokedAt: null
    })
});

print("KIỂM TRA HOÀN TẤT - KHÔNG THAY ĐỔI DATABASE");