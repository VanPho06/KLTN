import { randomUUID } from 'node:crypto';
import { Router, json, type RequestHandler } from 'express';
import type { RequestStaffActivationUseCase } from '../../../application/usecases/request-staff-activation.use-case.js';
import type { ActivateStaffAccountUseCase } from '../../../application/usecases/activate-staff-account.use-case.js';
import { StaffActivationController } from '../controllers/staff-activation.controller.js';
import { staffActivationErrorHandler } from '../middlewares/staff-activation-error.middleware.js';

export interface StaffActivationHttpDependencies {
  requestUseCase: Pick<RequestStaffActivationUseCase, 'execute'>;
  activateUseCase: Pick<ActivateStaffAccountUseCase, 'execute'>;
  consumeIngress(ip: string): Promise<void>;
}

/** Mount trong auth router, SAU guard Origin và TRƯỚC các error handler cuối. */
export function createStaffActivationRouter(dependencies: StaffActivationHttpDependencies): Router {
  const router = Router();
  const controller = new StaffActivationController(dependencies.requestUseCase, dependencies.activateUseCase);
  const prepare: RequestHandler = async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // Tạo tại server, không tin requestId do người dùng gửi trong body/header.
    res.set('X-Request-Id', randomUUID());
    try {
      const ip = req.ip ?? req.socket.remoteAddress;
      if (!ip) throw new Error('Không xác định được IP cho hạn mức kích hoạt');
      await dependencies.consumeIngress(ip);
      next();
    } catch (error: unknown) { next(error); }
  };
  const requireJson: RequestHandler = (req, res, next) => {
    if (!req.is('application/json')) {
      res.status(415).json({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Yêu cầu phải sử dụng application/json' } });
      return;
    }
    if (req.body !== undefined || req.readableEnded) {
      // Lỗi cấu hình server, không phải dữ liệu người dùng sai.
      next(new Error('Đặt auth router trước JSON parser toàn app'));
      return;
    }
    next();
  };
  router.post('/request', prepare, requireJson,
    json({ limit: '8kb', inflate: false, strict: true }), controller.request);
  router.post('/verify', prepare, requireJson,
    json({ limit: '8kb', inflate: false, strict: true }), controller.verify);
  router.use(staffActivationErrorHandler);
  return router;
}
