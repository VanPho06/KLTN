import { randomUUID } from 'node:crypto';
import type { Router, RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { ListStaffAccountUseCase } from '../../../application/usecases/list-staff-accounts.use-case.js';
import type { GetStaffAccountUseCase } from '../../../application/usecases/get-staff-account.use-case.js';
import type { AuthenticatedRequestHandler } from '../types/authenticated-request-handler.js';
import { StaffAccountReadController } from '../controllers/staff-account-read.controller.js';
import { staffAccountReadErrorHandler } from '../middlewares/staff-account-read-error.middleware.js';

export interface StaffAccountReadRouteUseCases {
  listStaffAccountUseCase: Pick<ListStaffAccountUseCase, 'execute'>;
  getStaffAccountUseCase: Pick<GetStaffAccountUseCase, 'execute'>;
}

/** Gọi một lần khi khởi động, sau guard Origin của auth router và trước error handlers. */
export function registerStaffAccountReadRoutes(
  router: Router,
  authenticate: AuthenticatedRequestHandler,
  useCases: StaffAccountReadRouteUseCases,
): void {
  const controller = new StaffAccountReadController(useCases.listStaffAccountUseCase, useCases.getStaffAccountUseCase);
  // Bucket đọc riêng để thao tác phân trang không tiêu thụ quota đăng nhập/OTP.
  // MemoryStore áp dụng trên từng instance; khi scale cần shared store/gateway limiter.
  const limiter = rateLimit({
    windowMs: 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Bạn gửi quá nhiều yêu cầu đọc nhân viên. Vui lòng thử lại sau' } },
  });
  const prepare: RequestHandler = (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    res.vary('Authorization');
    res.set('X-Request-Id', randomUUID());
    next();
  };
  // Phân quyền nằm trong use case, nên không gọi lặp requireFacilityPermission ở route.
  // GET không cần json() hoặc requireJson; tham số lấy từ query/params.
  router.get('/staff', prepare, limiter, authenticate, controller.list, staffAccountReadErrorHandler);
  router.get('/staff/:staffId', prepare, limiter, authenticate, controller.get, staffAccountReadErrorHandler);
}
