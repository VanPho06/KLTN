import type { PermissionCode } from './permission-registry.js';

// Phạm vi của thao tác/tài nguyên đang được kiểm tra.
export type PermissionScope =
  | { type: 'FACILITY'; facilityId: string }
  | { type: 'DEPARTMENT'; facilityId: string; departmentId: string };

// Dữ liệu đọc ghép từ một assignment và role tương ứng; không phải Mongoose model.
export interface StaffPermissionGrant {
  facilityId: string;
  assignmentStatus: string;
  scope: { type: string; departmentId: string | null };
  effectiveFrom: Date;
  effectiveTo: Date | null;
  revokedAt: Date | null;
  revokedBy: string | null;
  roleStatus: string;
  roleFacilityId: string | null;
  permissionsCode: readonly string[];
}

export function grantAllowsPermission(
  grant: StaffPermissionGrant,
  permission: PermissionCode,
  target: PermissionScope,
  now: Date,
): boolean {
  // A departmental clinical supervisor grant is never a facility grant.
  if (permission === 'vis.department.overview' && (target.type !== 'DEPARTMENT' || grant.scope.type !== 'DEPARTMENT')) return false;
  if (
    grant.assignmentStatus !== 'ACTIVE' ||
    grant.roleStatus !== 'ACTIVE' ||
    grant.revokedAt !== null ||
    grant.revokedBy !== null ||
    grant.facilityId !== target.facilityId ||
    (grant.roleFacilityId !== null && grant.roleFacilityId !== target.facilityId) ||
    !grant.permissionsCode.includes(permission)
  ) {
    console.log("false tại đây");
    return false;
    
  }

  const nowMs = now.getTime();
  const fromMs = grant.effectiveFrom instanceof Date
    ? grant.effectiveFrom.getTime()
    : Number.NaN;

  if (!Number.isFinite(nowMs) || !Number.isFinite(fromMs) || fromMs > nowMs) {
    return false;
  }

  if (grant.effectiveTo !== null) {
    const toMs = grant.effectiveTo instanceof Date
      ? grant.effectiveTo.getTime()
      : Number.NaN;
    // Khoảng hiệu lực [effectiveFrom, effectiveTo): đến đúng hạn là hết quyền.
    if (!Number.isFinite(toMs) || toMs <= fromMs || nowMs >= toMs) {
      return false;
    }
  }

  if (grant.scope.type === 'FACILITY') {
    // Quyền toàn cơ sở bao phủ khoa thuộc cơ sở đó.
    return grant.scope.departmentId === null;
  }

  // Quyền ở một khoa không được nâng thành quyền toàn cơ sở.
  return grant.scope.type === 'DEPARTMENT'
    && target.type === 'DEPARTMENT'
    && grant.scope.departmentId !== null
    && grant.scope.departmentId === target.departmentId;
}
