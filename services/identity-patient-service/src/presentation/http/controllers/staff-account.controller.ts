import { AccessAuthenticationError } from '../../../application/errors/access-authentication.error.js';
import { PermissionDeniedError } from '../../../application/errors/permission-denied.error.js';
import type { CreateStaffAccountUseCase } from '../../../application/usecases/create-staff-account.use-case.js';
import { createStaffAccountRequestSchema } from '../schemas/create-staff-account.request.js';
import type { StaffAccountRequestHandler } from '../types/staff-account-request-handler.js';

export class StaffAccountController {
  constructor(private readonly createStaffAccount: Pick<CreateStaffAccountUseCase, 'execute'>) {}

  readonly create: StaffAccountRequestHandler = async (req, res, next) => {
    try {
      const account = res.locals.authenticatedAccount;
      
      if (!account) throw new AccessAuthenticationError('AUTHENTICATION_REQUIRED');
      if (account.accountType !== 'STAFF') throw new PermissionDeniedError();
      const authorized = res.locals.authorizedFacility;
      const requestId = res.locals.staffCreateRequestId;
      if (!authorized || authorized.accountId !== account.accountId ||
          authorized.permission !== 'iam.staff.create' || authorized.scope.type !== 'FACILITY' || !requestId) {
        throw new Error('Route tạo nhân viên thiếu middleware/context bắt buộc');
      }

      const parsed = createStaffAccountRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: {
          code: 'VALIDATION_ERROR', message: 'Dữ liệu tạo nhân viên không hợp lệ',
          details: parsed.error.issues.map(issue => ({
            field: issue.path.join('.') || 'body',
            // Không phản chiếu tên/giá trị field lạ do client gửi vào thông báo.
            message: issue.code === 'unrecognized_keys' ? 'Dữ liệu chứa trường không được phép' : issue.message,
          })),
        } });
        return;
      }

      const data = await this.createStaffAccount.execute(
        { accountId: account.accountId, correlationId: requestId, ...((parsed.data.staffCode===undefined||parsed.data.departmentId!==undefined||parsed.data.specialtyIds!==undefined||parsed.data.licenseNo!==undefined)&&req.get('authorization') ? {authorizationHeader:req.get('authorization')!}: {}) },
        {
          ...(parsed.data.staffCode===undefined?{}:{staffCode:parsed.data.staffCode}), fullName: parsed.data.fullName,
          ...(parsed.data.departmentId===undefined?{}:{departmentId:parsed.data.departmentId}),
          ...(parsed.data.specialtyIds===undefined?{}:{specialtyIds:parsed.data.specialtyIds}),
          ...(parsed.data.licenseNo===undefined?{}:{licenseNo:parsed.data.licenseNo}),
          jobType: parsed.data.jobType, phone: parsed.data.phone, password: parsed.data.password,
          ...(parsed.data.email === undefined ? {} : { email: parsed.data.email }),
        },
      );
      res.status(201).json({ data, message: 'Đã tạo tài khoản nhân viên, đang chờ kích hoạt' });
    } catch (error: unknown) {
      next(error);
    }
  };
}
