import { randomUUID } from 'node:crypto';
import { staffProfileHandler } from '../controllers/staff-profile.controller.js';
import { ManageStaffProfileUseCase } from '../../../application/usecases/manage-staff-profile.use-case.js';
import { MongoStaffProfileRepository } from '../../../infrastructure/database/mongoose/repositories/mongo-staff-profile.repository.js';
import { verifyStaffCatalog } from '../../../infrastructure/staff-catalog-directory.js';
import { json, type Router, type RequestHandler } from 'express';
import type { CreateStaffAccountUseCase } from '../../../application/usecases/create-staff-account.use-case.js';
import type { ResolveStaffFacilityScopeUseCase } from '../../../application/usecases/resolve-staff-facility-scope.use-case.js';
import type { RequireStaffPermissionUseCase } from '../../../application/usecases/require-staff-permission.use-case.js';
import { StaffAccountController } from '../controllers/staff-account.controller.js';
import { createRequireFacilityPermissionMiddleware } from '../middlewares/require-facility-permission.middleware.js';
import { staffAccountErrorHandler } from '../middlewares/staff-account-error.middleware.js';
import type { AuthenticatedRequestHandler } from '../types/authenticated-request-handler.js';
import type { StaffAccountRequestHandler } from '../types/staff-account-request-handler.js';

export interface CreateStaffAccountRouteUseCases {
  createStaffAccountUseCase: Pick<CreateStaffAccountUseCase, 'execute'>;
  resolveStaffFacilityScopeUseCase: ResolveStaffFacilityScopeUseCase;
  requireStaffPermissionUseCase: RequireStaffPermissionUseCase;
}

export interface CreateStaffAccountRouteOptions {
  allowedOrigins: readonly string[];
  // Dùng limiter đã có của dự án; không cho phép quên gắn khi nối route.
  limiter: RequestHandler;
}

export function registerCreateStaffAccountRoute(
  router: Router,
  authenticate: AuthenticatedRequestHandler,
  useCases: CreateStaffAccountRouteUseCases,
  options: CreateStaffAccountRouteOptions,
): void {
  const origins = new Set(options.allowedOrigins);
  if (!origins.size || typeof options.limiter !== 'function') throw new Error('Thiếu cấu hình bảo vệ API tạo nhân viên');
  for (const origin of origins) {
    const url = new URL(origin);
    if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol)) {
      throw new Error('Origin tạo nhân viên không hợp lệ');
    }
  }
  const prepareRequest: StaffAccountRequestHandler = (req, res, next) => {
    res.set('Cache-Control', 'no-store'); res.vary('Authorization');
    // Không tin X-Request-Id do client tự gửi. Chưa có hợp đồng trust gateway cho header này.
    const requestId = randomUUID();
    res.locals.staffCreateRequestId = requestId;
    res.set('X-Request-Id', requestId);
    const origin = req.get('origin');
    if ((origin && !origins.has(origin)) || (!origin && req.get('sec-fetch-site') === 'cross-site')) {
      res.status(403).json({ error: { code: 'ORIGIN_NOT_ALLOWED', message: 'Nguồn gửi yêu cầu không được phép' } });
      return;
    }
    next();
  };
  const requireJson: StaffAccountRequestHandler = (req, res, next) => {
    if (!req.is('application/json')) {
      res.status(415).json({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Yêu cầu phải sử dụng application/json' } });
      return;
    }
    // Parser toàn app đặt trước auth sẽ làm mất giới hạn/kiểm soát inflate ở route.
    if (req.body !== undefined || req.readableEnded) {
      next(new Error('Đặt auth router trước parser JSON toàn app để áp dụng giới hạn riêng của route'));
      return;
    }
    next();
  };

  const requireStaffCreate = createRequireFacilityPermissionMiddleware(
    'iam.staff.create', useCases.resolveStaffFacilityScopeUseCase, useCases.requireStaffPermissionUseCase,
  );
  const staffProfile=new ManageStaffProfileUseCase(new MongoStaffProfileRepository(),verifyStaffCatalog);
  const requireStaffRead = createRequireFacilityPermissionMiddleware('iam.staff.read',useCases.resolveStaffFacilityScopeUseCase,useCases.requireStaffPermissionUseCase);
  router.get('/staff/:staffId/profile',prepareRequest,options.limiter,authenticate,requireStaffRead,requireStaffCreate,staffProfileHandler(staffProfile,false),staffAccountErrorHandler);
  router.patch('/staff/:staffId/profile',prepareRequest,options.limiter,authenticate,requireStaffRead,requireStaffCreate,requireJson,json({limit:'8kb',inflate:false,strict:true}),staffProfileHandler(staffProfile,true),staffAccountErrorHandler);
  const controller = new StaffAccountController(useCases.createStaffAccountUseCase);
  router.post('/staff',
    prepareRequest, options.limiter, authenticate, requireStaffCreate, requireJson,
    json({ limit: '8kb', inflate: false, strict: true }),
    controller.create, staffAccountErrorHandler,
  );
}
