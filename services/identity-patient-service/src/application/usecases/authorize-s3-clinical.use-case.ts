import type { S2CatalogAuthorizationDependencies } from './authorize-s2-catalog.use-case.js';
import type { ClinicalDoctorRepository } from '../ports/clinical-doctor.repository.js';
import type { PermissionCode } from '../../domain/authorization/permission-registry.js';
import { PermissionDeniedError } from '../errors/permission-denied.error.js';
export class AuthorizeS3ClinicalUseCase {
  constructor(private readonly dependencies: S2CatalogAuthorizationDependencies,
    private readonly doctors: ClinicalDoctorRepository) {}
  async execute(token: string, permission: PermissionCode) {
    const account = await this.dependencies.authenticateAccessTokenUseCase.execute(token);
    if (account.accountType !== 'STAFF' || !account.staffId) throw new PermissionDeniedError();
    const scope = await this.dependencies.resolveStaffFacilityScopeUseCase.execute(account.accountId);
    await this.dependencies.requireStaffPermissionUseCase.execute({accountId:account.accountId,permission,scope});
    const nurseOnly = permission === 'cln.nursing.read' || permission === 'cln.nursing.write';
    const active = nurseOnly
      ? await this.doctors.isActiveNurse(account.accountId,account.staffId,scope.facilityId)
      : await this.doctors.isActiveDoctor(account.accountId,account.staffId,scope.facilityId);
    if (!active) throw new PermissionDeniedError();
    return {contractVersion:1 as const,allowed:true as const,permission,accountId:account.accountId,
      staffId:account.staffId,facilityId:scope.facilityId,jobType: nurseOnly ? 'NURSE' as const : 'DOCTOR' as const};
  }
}
