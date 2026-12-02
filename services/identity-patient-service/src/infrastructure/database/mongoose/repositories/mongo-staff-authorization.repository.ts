import { Types } from "mongoose";
import { StaffAuthorizationPrincipal, StaffAuthorizationRepository } from "../../../../application/ports/staff-authorization.repository.js";
import { StaffPermissionGrant } from "../../../../domain/authorization/staff-permission-policy.js";
import { UserAccount as UserAccountModel } from "../models/user-account.model.js";
import { StaffModel } from "../models/staff.model.js";
import { RoleAssignmentModel } from "../models/role-assignment.model.js";
import { RoleModel } from "../models/roles.model.js";

function isObjectIdString(value: string): boolean {
    return typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
}
export class MongoStaffAuthorizationRepository implements StaffAuthorizationRepository {
    async findPrincipal(accountId: string): Promise<StaffAuthorizationPrincipal | null> {
        if (!isObjectIdString(accountId)) return null;
        const account = await UserAccountModel.findById(accountId)
            .select({ _id: 1, accountType: 1, status: 1, staffId: 1 }).lean().exec()
        if (!account || !(account.staffId instanceof Types.ObjectId)) return null;
        const staff = await StaffModel.findById(account.staffId)
            .select({ _id: 1, userAccountId: 1, status: 1, facilityId: 1, jobType: 1 }).lean().exec()
        if (!staff || !(staff.facilityId instanceof Types.ObjectId)) return null;
        return {
            accountId: account._id.toHexString(),
            accountType: account.accountType,
            accountStatus: account.status,
            staffId: staff._id.toHexString(),
            staffAccountId: staff.userAccountId?.toHexString() ?? null,
            staffStatus: staff.status,
            jobType: staff.jobType,
            facilityId: staff.facilityId.toHexString(),
        }
    }
    async findCandidateGrants(accountId: string, facilityId: string): Promise<StaffPermissionGrant[]> {
        if (!isObjectIdString(accountId) || !isObjectIdString(facilityId)) return [];

        const assignments = await RoleAssignmentModel.find({
            accountId: new Types.ObjectId(accountId),
            facilityId: new Types.ObjectId(facilityId),
            status: 'ACTIVE',
        }).select({
            _id: 0, facilityId: 1, roleId: 1, scope: 1, status: 1,
            effectiveFrom: 1, effectiveTo: 1, revokedAt: 1, revokedBy: 1,
        })
            .lean()
            .exec();
        if (assignments.length === 0) return [];
        const roleIds = assignments
            .map((assignment) => assignment.roleId)
            .filter((id) => id instanceof Types.ObjectId);

        const roles = await RoleModel.find({ _id: { $in: roleIds } })
            .select({ _id: 1, facilityId: 1, status: 1, permissionsCode: 1 })
            .lean()
            .exec();
        const rolesById = new Map(
            roles.map((role) => [role._id.toHexString(), role] as const),
        );
        const grants: StaffPermissionGrant[] = [];

        for (const assignment of assignments) {
            if (
                !(assignment.roleId instanceof Types.ObjectId) ||
                !(assignment.facilityId instanceof Types.ObjectId) ||
                !assignment.scope
            ) continue;

            const role = rolesById.get(assignment.roleId.toHexString());
            if (!role || !Array.isArray(role.permissionsCode)) continue;

            // null có nghĩa role dùng chung. Thiếu/sai field không tự thành role dùng chung.
            if (role.facilityId !== null && !(role.facilityId instanceof Types.ObjectId)) {
                continue;
            }

            grants.push({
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
                permissionsCode: [...role.permissionsCode],
            });
        }

        return grants;

    }

}