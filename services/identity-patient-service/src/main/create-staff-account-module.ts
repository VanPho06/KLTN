import { verifyStaffCatalog } from '../infrastructure/staff-catalog-directory.js';
import { CreateStaffAccountUseCase } from '../application/usecases/create-staff-account.use-case.js';
import type { RequireStaffPermissionUseCase } from '../application/usecases/require-staff-permission.use-case.js';
import type { PasswordHasher } from '../application/ports/password-hasher.js';
import type { StaffAuthorizationRepository } from '../application/ports/staff-authorization.repository.js';
import type { StaffAccountIdentifierNormalizer } from '../application/ports/staff-account-identifier-normalizer.js';
import { normalizePhone, normalizeEmail } from '../application/validation/account-identifiers.js';
import { MongoStaffAccountRepository } from '../infrastructure/database/mongoose/repositories/mongo-staff-account.repository.js';

export interface StaffAccountModuleDependencies {
  passwordHasher: PasswordHasher;
  staffAuthorization: StaffAuthorizationRepository;
  requireStaffPermissionUseCase: RequireStaffPermissionUseCase;
  // Nếu project đã có helper chung mới hơn, truyền đúng implementation đó.
  identifiers?: StaffAccountIdentifierNormalizer;
}

export function createStaffAccountModule(dependencies: StaffAccountModuleDependencies) {
  const staffAccounts = new MongoStaffAccountRepository();
  const identifiers = dependencies.identifiers ?? { normalizePhone, normalizeEmail };
  return {
    createStaffAccountUseCase: new CreateStaffAccountUseCase(
      staffAccounts,
      dependencies.staffAuthorization,
      dependencies.requireStaffPermissionUseCase,
      dependencies.passwordHasher,
      identifiers,
      verifyStaffCatalog,
    ),
  };
}
