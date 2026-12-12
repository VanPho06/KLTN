import { Types, type ClientSession } from 'mongoose';
import { PermissionDeniedError } from '../../../../application/errors/permission-denied.error.js';
import { grantAllowsPermission } from '../../../../domain/authorization/staff-permission-policy.js';
import type { PermissionCode } from '../../../../domain/authorization/permission-registry.js';
import { UserAccount as UserAccountModel } from '../models/user-account.model.js';
import { StaffModel } from '../models/staff.model.js';
import { RoleAssignmentModel } from '../models/role-assignment.model.js';
import { RoleModel } from '../models/roles.model.js';

export interface StaffCreateAuthorityInput {
  actorAccountId: Types.ObjectId;
  actorStaffId: Types.ObjectId;
  facilityId: Types.ObjectId;
}

export interface StaffCreateAuthority {
  roleId: Types.ObjectId;
  assignmentId: Types.ObjectId;
  roleCode: string;
}

/**
 * Chỉ gọi trong transaction của S1. Các $inc thực sự thay đổi document để
 * cạnh tranh với thao tác khóa tài khoản/nhân viên, thu hồi assignment hoặc sửa role.
 * Không tăng tokenVersion và không cấp thêm quyền.
 */
export async function acquireStaffCreateAuthority(
  input: StaffCreateAuthorityInput,
  session: ClientSession,
  permission: PermissionCode = 'iam.staff.create',
): Promise<StaffCreateAuthority> {
  if (!session.inTransaction()) throw new Error('Thiếu transaction khi kiểm tra quyền ghi');
  const { actorAccountId, actorStaffId, facilityId } = input;
  const options = { session, timestamps: false };

  const account = await UserAccountModel.updateOne(
    { _id: actorAccountId, accountType: 'STAFF', status: 'ACTIVE', mustChangePassword: {$ne:true}, staffId: actorStaffId },
    { $inc: { version: 1 } },
    options,
  ).exec();
  if (account.matchedCount !== 1 || account.modifiedCount !== 1) throw new PermissionDeniedError();

  const staff = await StaffModel.updateOne(
    { _id: actorStaffId, userAccountId: actorAccountId, facilityId, status: 'ACTIVE' },
    { $inc: { version: 1 } },
    options,
  ).exec();
  if (staff.matchedCount !== 1 || staff.modifiedCount !== 1) throw new PermissionDeniedError();

  const assignments = await RoleAssignmentModel.find({
    accountId: actorAccountId, facilityId, status: 'ACTIVE',
    'scope.type': 'FACILITY', 'scope.departmentId': null,
    revokedAt: null, revokedBy: null,
  }).sort({ _id: 1 }).session(session).lean().exec();

  for (const assignment of assignments) {
    if (!(assignment.roleId instanceof Types.ObjectId) || !assignment.scope) continue;
    console.log(assignment.roleId)
    
    const role = await RoleModel.findById(assignment.roleId).session(session).lean().exec();
    if (
      !role || !Array.isArray(role.permissionsCode) ||
      (role.facilityId !== null && !(role.facilityId instanceof Types.ObjectId))
    ) continue;

    const allowed = grantAllowsPermission({
      facilityId: assignment.facilityId.toHexString(),
      assignmentStatus: assignment.status,
      scope: {
        type: assignment.scope.type,
        departmentId: assignment.scope.departmentId?.toHexString() ?? null,
      },
      effectiveFrom: assignment.effectiveFrom,
      effectiveTo: assignment.effectiveTo ?? null,
      revokedAt: assignment.revokedAt ?? null,
      revokedBy: assignment.revokedBy?.toHexString() ?? null,
      roleStatus: role.status,
      roleFacilityId: role.facilityId?.toHexString() ?? null,
      permissionsCode: role.permissionsCode,
    }, permission, { type: 'FACILITY', facilityId: facilityId.toHexString() }, new Date());
    if (!allowed) continue;

    // Khóa role đã dùng để ra quyết định. Chỉ null tường minh là role dùng chung.
    const guardedRole = await RoleModel.updateOne(
      {
        _id: role._id, status: 'ACTIVE', permissionsCode: permission,
        $or: [{ facilityId }, { facilityId: { $type: 'null' } }],
      },
      { $inc: { version: 1 } },
      options,
    ).exec();
    if (guardedRole.matchedCount !== 1 || guardedRole.modifiedCount !== 1) {
      throw new PermissionDeniedError();
    }

    // MongoDB kiểm tra lại khoảng thời gian [from, to) bằng đồng hồ server.
    // Đây là mốc lấy quyết định quyền của thao tác, không phải lời hứa rằng
    // assignment sẽ chưa hết hạn tại từng mili-giây cho đến lúc commit.
    const guardedAssignment = await RoleAssignmentModel.updateOne(
      {
        _id: assignment._id, accountId: actorAccountId, facilityId,
        roleId: role._id, status: 'ACTIVE',
        'scope.type': 'FACILITY', 'scope.departmentId': null,
        revokedAt: null, revokedBy: null,
        $expr: {
          $and: [
            { $lte: ['$effectiveFrom', '$$NOW'] },
            { $or: [
              { $eq: [{ $ifNull: ['$effectiveTo', null] }, null] },
              { $gt: ['$effectiveTo', '$$NOW'] },
            ] },
          ],
        },
      },
      { $inc: { version: 1 } },
      options,
    ).exec();
    if (guardedAssignment.matchedCount !== 1 || guardedAssignment.modifiedCount !== 1) continue;

    return { roleId: role._id, assignmentId: assignment._id, roleCode: role.roleCode };
  }

  throw new PermissionDeniedError();
}
