import type { StaffAuthorizationRepository } from '../ports/staff-authorization.repository.js';
import { PermissionDeniedError } from '../errors/permission-denied.error.js';
import { isPermissionCode, type PermissionCode } from '../../domain/authorization/permission-registry.js';
import { grantAllowsPermission, type PermissionScope } from '../../domain/authorization/staff-permission-policy.js';

/** Self-service UI capability snapshot. Never an authorization decision for a later write. */
export class GetMyPermissionsUseCase {
  constructor(
    private readonly repository: StaffAuthorizationRepository,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async execute(accountId: string, staffId: string) {
    const principal = await this.repository.findPrincipal(accountId);
    if (!principal || principal.accountId !== accountId || principal.staffId !== staffId ||
        principal.accountType !== 'STAFF' || principal.accountStatus !== 'ACTIVE' ||
        principal.staffAccountId !== accountId || principal.staffStatus !== 'ACTIVE' ||
        !principal.facilityId) {
      throw new PermissionDeniedError();
    }
    const scope: PermissionScope = { type: 'FACILITY', facilityId: principal.facilityId };
    const grants = await this.repository.findCandidateGrants(accountId, principal.facilityId);
    const now = this.clock();
    const permissions = new Set<PermissionCode>();
    for (const grant of grants) {
      for (const permission of grant.permissionsCode) {
        if (isPermissionCode(permission) && grantAllowsPermission(grant, permission, scope, now)) {
          permissions.add(permission);
        }
      }
    }
    const clinicalDepartmentIds = new Set<string>();
    if (principal.jobType === 'DOCTOR') for (const grant of grants) {
      const departmentId = grant.scope.departmentId;
      if (grant.scope.type === 'DEPARTMENT' && departmentId && /^[a-f0-9]{24}$/.test(departmentId) &&
          grantAllowsPermission(grant,'vis.department.overview',{type:'DEPARTMENT',facilityId:scope.facilityId,departmentId},now)) clinicalDepartmentIds.add(departmentId);
    }
    return { accountId, staffId, facilityId: scope.facilityId, scope: 'FACILITY' as const, ...(clinicalDepartmentIds.size?{clinicalDepartmentIds:[...clinicalDepartmentIds].sort()}:{}),
      permissions: [...permissions].sort(), observedAt: now.toISOString() };
  }
}
