const s1 = db.getSiblingDB("shms_identity_patient");

const keepIdText = "7f528d110000000000000001";
const keepId = ObjectId(keepIdText);

// Kiểm tra nhân viên cần giữ có tồn tại hay không.
const keepStaff = s1.staff.findOne({
  _id: keepId
});

if (!keepStaff) {
  throw new Error("Không tìm thấy nhân viên cần giữ!");
}

// Điều kiện: xóa tất cả nhân viên NGOẠI TRỪ keepId.
const filter = {
  _id: { $ne: keepId }
};

// Danh sách dự kiến bị xóa.
const staffToDelete = s1.staff.find(
  filter,
  {
    _id: 1,
    staffCode: 1,
    fullName: 1,
    facilityId: 1,
    userAccountId: 1
  }
).toArray();

const idsToDelete = staffToDelete.map(x => x._id);

print("=== NHÂN VIÊN ĐƯỢC GIỮ ===");
printjson(keepStaff);

print("=== DANH SÁCH NHÂN VIÊN SẼ XÓA ===");
printjson(staffToDelete);

print("Số nhân viên sẽ xóa:", staffToDelete.length);

// Kiểm tra tài khoản và phân quyền có liên kết với nhân viên bị xóa.
printjson({
  linkedUserAccounts: s1.user_accounts.countDocuments({
    staffId: { $in: idsToDelete }
  }),
  roleAssignmentsReferencingDeletedStaff:
    s1.role_assignments.countDocuments({
      $or: [
        { assignedBy: { $in: idsToDelete } },
        { revokedBy: { $in: idsToDelete } }
      ]
    })
});

// Mặc định chỉ xem trước.
if (process.env.SHMS_STAFF_PRUNE_APPLY !== "YES") {
  print("DRY-RUN: Chưa xóa dữ liệu.");
} else {
  if (
    process.env.SHMS_STAFF_PRUNE_CONFIRM !==
    `DELETE-ALL-EXCEPT-${keepIdText}`
  ) {
    throw new Error("Thiếu xác nhận xóa staff.");
  }

  const expected = Number(
    process.env.SHMS_STAFF_PRUNE_EXPECTED
  );

  if (
    !Number.isInteger(expected) ||
    expected !== staffToDelete.length
  ) {
    throw new Error(
      "Số nhân viên đã thay đổi so với lần kiểm tra."
    );
  }

  const result = s1.staff.deleteMany(filter);

  print("Đã xóa:", result.deletedCount);

  const remaining = s1.staff.find({}).toArray();

  if (
    remaining.length !== 1 ||
    !remaining[0]._id.equals(keepId)
  ) {
    throw new Error(
      "Cảnh báo: Dữ liệu staff còn lại không đúng dự kiến!"
    );
  }

  print("HOÀN TẤT: Chỉ còn nhân viên cần giữ.");
  printjson(remaining[0]);
}