import type { Request, Response, RequestHandler } from 'express';
import type { StaffActivationContext } from '../../../application/dtos/activate-staff-account.input.js';
import type { RequestStaffActivationUseCase } from '../../../application/usecases/request-staff-activation.use-case.js';
import type { ActivateStaffAccountUseCase } from '../../../application/usecases/activate-staff-account.use-case.js';
import { requestStaffActivationSchema, verifyStaffActivationSchema } from '../schemas/staff-activation.schema.js';

function contextFrom(req: Request, res: Response): StaffActivationContext {
  const ip = req.ip ?? req.socket.remoteAddress;
  const requestId = res.getHeader('X-Request-Id');
  if (!ip || typeof requestId !== 'string') throw new Error('Thiếu context HTTP của kích hoạt nhân viên');
  return { ip, requestId };
}

export class StaffActivationController {
  constructor(
    private readonly requestUseCase: Pick<RequestStaffActivationUseCase, 'execute'>,
    private readonly activateUseCase: Pick<ActivateStaffAccountUseCase, 'execute'>,
  ) {}

  readonly request: RequestHandler = async (req, res, next) => {
    try {
      const parsed = requestStaffActivationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: {
          code: 'VALIDATION_ERROR', message: 'Dữ liệu yêu cầu mã không hợp lệ',
          details: parsed.error.issues.map(issue => ({ field: issue.path.join('.') || 'body', message: issue.message })),
        } });
        return;
      }
      const data = await this.requestUseCase.execute(parsed.data, contextFrom(req, res));
      res.status(202).json({ data, message: 'Nếu số điện thoại đủ điều kiện, mã kích hoạt sẽ được gửi' });
    } catch (error: unknown) { next(error); }
  };

  readonly verify: RequestHandler = async (req, res, next) => {
    try {
      const parsed = verifyStaffActivationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: {
          code: 'VALIDATION_ERROR', message: 'Dữ liệu kích hoạt không hợp lệ',
          details: parsed.error.issues.map(issue => ({ field: issue.path.join('.') || 'body', message: issue.message })),
        } });
        return;
      }
      const data = await this.activateUseCase.execute(parsed.data, contextFrom(req, res));
      res.status(200).json({ data, message: 'Kích hoạt thành công. Hãy đăng nhập bằng mật khẩu vừa đặt' });
    } catch (error: unknown) { next(error); }
  };
}
