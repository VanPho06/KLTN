import type {
  DiagnosticStaffDirectoryPort,
  DiagnosticStaffRole
} from '../ports/diagnostic-staff-directory.port.js';

import {
  AuthorizeS2CatalogUseCase
} from './authorize-s2-catalog.use-case.js';

import {
  PermissionDeniedError
} from '../errors/permission-denied.error.js';

export class VerifyDiagnosticStaffUseCase {
  constructor(
    private readonly authorization:
      Pick<AuthorizeS2CatalogUseCase, 'execute'>,

    private readonly directory:
      DiagnosticStaffDirectoryPort
  ) {}

  async execute(
    token: string,
    staffId: string,
    role: DiagnosticStaffRole
  ) {
    const actor = await this.authorization.execute(
      token,
      'dia.catalog.manage'
    );

    const staff = await this.directory.findEligible(
      actor.facilityId,
      staffId,
      role
    );

    if (!staff) {
      throw new PermissionDeniedError();
    }

    return staff;
  }
}