import {
  isPermissionCode,
  type PermissionCode,
} from '../../../domain/authorization/permission-registry.js';
import { AccessAuthenticationError } from '../../../application/errors/access-authentication.error.js';
import { PermissionDeniedError } from '../../../application/errors/permission-denied.error.js';
import type { ResolveStaffFacilityScopeUseCase } from '../../../application/usecases/resolve-staff-facility-scope.use-case.js';
import type { RequireStaffPermissionUseCase } from '../../../application/usecases/require-staff-permission.use-case.js';
import type { FacilityAuthorizedRequestHandler } from '../types/facility-authorized-request-handler.js';

export function createRequireFacilityPermissionMiddleware(
  permission: PermissionCode,
  resolveScope: Pick<ResolveStaffFacilityScopeUseCase, 'execute'>,
  requirePermission: Pick<RequireStaffPermissionUseCase, 'execute'>,
): FacilityAuthorizedRequestHandler {
  // permission phải là cấu hình của route, không lấy từ request.
  if (!isPermissionCode(permission)) {
    throw new Error('Route cấu hình mã quyền không có trong registry');
  }

  return async (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    delete res.locals.authorizedFacility;

    try {
      const account = res.locals.authenticatedAccount;
      if (!account) {
        throw new AccessAuthenticationError('AUTHENTICATION_REQUIRED');
      }
      if (account.accountType !== 'STAFF') {
        throw new PermissionDeniedError();
      }

      const scope = await resolveScope.execute(account.accountId);

      await requirePermission.execute({
        accountId: account.accountId,
        permission,
        scope,
      });

      // Chỉ ghi dấu kiểm tra sau khi use case hoàn tất thành công.
      res.locals.authorizedFacility = {
        accountId: account.accountId,
        permission,
        scope,
      };
    } catch (error: unknown) {
     
      next(error);
      return;
    }

    next();
  };
}
