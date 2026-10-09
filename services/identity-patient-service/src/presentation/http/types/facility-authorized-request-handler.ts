import type { Request, RequestHandler } from 'express';
import type { PermissionCode } from '../../../domain/authorization/permission-registry.js';
import type { StaffFacilityScope } from '../../../application/usecases/resolve-staff-facility-scope.use-case.js';
import type { AuthenticationLocals } from './authenticated-request-handler.js';

export interface FacilityAuthorizationLocals extends AuthenticationLocals {
  authorizedFacility?: {
    accountId: string;
    permission: PermissionCode;
    scope: StaffFacilityScope;
  };
}

export type FacilityAuthorizedRequestHandler = RequestHandler<
  Request['params'],
  unknown,
  unknown,
  Request['query'],
  FacilityAuthorizationLocals
>;
