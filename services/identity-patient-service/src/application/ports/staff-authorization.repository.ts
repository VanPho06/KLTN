import type { StaffPermissionGrant } from '../../domain/authorization/staff-permission-policy.js';

export interface StaffAuthorizationPrincipal {
  accountId: string;
  accountType: string;
  accountStatus: string;
  staffId: string;
  staffAccountId: string | null;
  staffStatus: string;
  jobType?: string;
  facilityId: string;
}

export interface StaffAuthorizationRepository {
  findPrincipal(accountId: string): Promise<StaffAuthorizationPrincipal | null>;

  // Chỉ là các ứng viên; use case/domain vẫn kiểm tra hiệu lực và phạm vi.
  findCandidateGrants(
    accountId: string,
    facilityId: string,
  ): Promise<StaffPermissionGrant[]>;
}
