import { AccessAuthenticationError } from '../../../application/errors/access-authentication.error.js';
import { PermissionDeniedError } from '../../../application/errors/permission-denied.error.js';
import type { ListStaffAccountUseCase } from '../../../application/usecases/list-staff-accounts.use-case.js';
import type { GetStaffAccountUseCase } from '../../../application/usecases/get-staff-account.use-case.js';
import type { AuthenticatedRequestHandler } from '../types/authenticated-request-handler.js';
import {
  listStaffAccountsQuerySchema, getStaffAccountParamsSchema, getStaffAccountQuerySchema,
} from '../schemas/staff-account-read.request.js';

export class StaffAccountReadController {
  constructor(
    private readonly listAccounts: Pick<ListStaffAccountUseCase, 'execute'>,
    private readonly getAccount: Pick<GetStaffAccountUseCase, 'execute'>,
  ) {}

  readonly list: AuthenticatedRequestHandler = async (req, res, next) => {
    try {
      const actor = res.locals.authenticatedAccount;
      if (!actor) throw new AccessAuthenticationError('AUTHENTICATION_REQUIRED');
      if (actor.accountType !== 'STAFF') throw new PermissionDeniedError();
      const parsed = listStaffAccountsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({ error: {
          code: 'INVALID_STAFF_QUERY', message: 'Tham số tìm kiếm nhân viên không hợp lệ',
          details: parsed.error.issues.map(issue => ({
            field: issue.path.join('.') || 'query',
            message: issue.code === 'unrecognized_keys' ? 'Query chứa trường không được phép' : issue.message,
          })),
        } });
        return;
      }
      // Không truyền query thô xuống MongoDB; chuyển từng field đã được parse.
      const q = parsed.data;
      const result = await this.listAccounts.execute({ accountId: actor.accountId }, {
        ...(q.page === undefined ? {} : { page: q.page }),
        ...(q.pageSize === undefined ? {} : { pageSize: q.pageSize }),
        ...(q.q === undefined ? {} : { q: q.q }),
        ...(q.departmentId===undefined?{}:{departmentId:q.departmentId}),
        ...(q.specialtyId===undefined?{}:{specialtyId:q.specialtyId}),
        ...(q.jobType === undefined ? {} : { jobType: q.jobType }),
        ...(q.staffStatus === undefined ? {} : { staffStatus: q.staffStatus }),
        ...(q.accountStatus === undefined ? {} : { accountStatus: q.accountStatus }),
      });
      res.status(200).json(result);
    } catch (error: unknown) { next(error); }
  };

  readonly get: AuthenticatedRequestHandler = async (req, res, next) => {
    try {
      const actor = res.locals.authenticatedAccount;
      if (!actor) throw new AccessAuthenticationError('AUTHENTICATION_REQUIRED');
      if (actor.accountType !== 'STAFF') throw new PermissionDeniedError();
      const params = getStaffAccountParamsSchema.safeParse(req.params);
      if (!params.success) {
        res.status(400).json({ error: { code: 'INVALID_STAFF_ID', message: 'staffId không hợp lệ' } });
        return;
      }
       
      if (!getStaffAccountQuerySchema.safeParse(req.query).success) {
        res.status(400).json({ error: { code: 'INVALID_STAFF_QUERY', message: 'API chi tiết không nhận query bổ sung' } });
        return;
      }
      const data = await this.getAccount.execute({ accountId: actor.accountId }, params.data.staffId);
      res.status(200).json( data );
     
      
    } catch (error: unknown) { next(error); }
  };
}
