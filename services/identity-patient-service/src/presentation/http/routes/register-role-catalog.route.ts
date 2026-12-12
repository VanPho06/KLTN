import type { Router } from 'express';
import { registerAdminRoleAssignmentRoutes } from './admin-role-assignment.routes.js';
import type { ResolveStaffFacilityScopeUseCase } from '../../../application/usecases/resolve-staff-facility-scope.use-case.js';
import type { RequireStaffPermissionUseCase } from '../../../application/usecases/require-staff-permission.use-case.js';
import type { ListRoleCatalogUseCase } from '../../../application/usecases/list-role-catalog.use-case.js';
import { RoleCatalogController } from '../controllers/role-catalog.controller.js';
import { createRequireFacilityPermissionMiddleware } from '../middlewares/require-facility-permission.middleware.js';
import type { AuthenticatedRequestHandler } from '../types/authenticated-request-handler.js';

export interface RoleCatalogRouteUseCases {
  resolveStaffFacilityScopeUseCase: ResolveStaffFacilityScopeUseCase;
  requireStaffPermissionUseCase: RequireStaffPermissionUseCase;
  listRoleCatalogUseCase: ListRoleCatalogUseCase;
}

export function registerRoleCatalogRoute(
  router: Router,
  authenticate: AuthenticatedRequestHandler,
  useCases: RoleCatalogRouteUseCases,
): void {
  const controller = new RoleCatalogController(useCases.listRoleCatalogUseCase);

  const requireRoleRead = createRequireFacilityPermissionMiddleware(
    'iam.role.read',
    useCases.resolveStaffFacilityScopeUseCase,
    useCases.requireStaffPermissionUseCase,
  );

  router.get('/roles', authenticate, requireRoleRead, controller.list);
  registerAdminRoleAssignmentRoutes(router, authenticate, useCases);
}
