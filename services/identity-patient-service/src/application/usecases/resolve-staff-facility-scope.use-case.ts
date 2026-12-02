import type { PermissionScope } from '../../domain/authorization/staff-permission-policy.js';
import { PermissionDeniedError } from '../errors/permission-denied.error.js';
import type { StaffAuthorizationRepository } from '../ports/staff-authorization.repository.js';

export type StaffFacilityScope = Extract<PermissionScope, { type: 'FACILITY' }> & { jobType?: string };

// Xác định cơ sở của actor từ DB; không lấy facilityId do client tự khai.
export class ResolveStaffFacilityScopeUseCase {
  constructor(private readonly authorization: StaffAuthorizationRepository) {}

  async execute(accountId: string): Promise<StaffFacilityScope> {
    const principal = await this.authorization.findPrincipal(accountId);

    if (
      !principal ||
      principal.accountId !== accountId ||
      principal.accountType !== 'STAFF' ||
      principal.accountStatus !== 'ACTIVE' ||
      principal.staffStatus !== 'ACTIVE' ||
      principal.staffAccountId !== accountId ||
      !principal.facilityId
    ) {
      throw new PermissionDeniedError();
    }

    return { type: 'FACILITY', facilityId: principal.facilityId, ...(principal.jobType ? { jobType: principal.jobType } : {}) };
  }
}
