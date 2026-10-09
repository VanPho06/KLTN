import type { ListRoleCatalogUseCase } from '../../../application/usecases/list-role-catalog.use-case.js';
import type { FacilityAuthorizedRequestHandler } from '../types/facility-authorized-request-handler.js';

export class RoleCatalogController {
  constructor(private readonly listRoles: Pick<ListRoleCatalogUseCase, 'execute'>) {}

  readonly list: FacilityAuthorizedRequestHandler = async (_req, res, next) => {
    const account = res.locals.authenticatedAccount;
    const authorization = res.locals.authorizedFacility;

    if (
      !account || !authorization ||
      authorization.accountId !== account.accountId ||
      authorization.permission !== 'iam.role.read' ||
      authorization.scope.type !== 'FACILITY'
    ) {
      next(new Error('Route danh mục vai trò thiếu context phân quyền phù hợp'));
      return;
    }

    try {
      const facilityId = authorization.scope.facilityId;
      const roles = await this.listRoles.execute(facilityId);

      res.set('Cache-Control', 'no-store');
      res.status(200).json({ data: { facilityId, roles } });
    } catch (error: unknown) {
      next(error);
    }
  };
}
