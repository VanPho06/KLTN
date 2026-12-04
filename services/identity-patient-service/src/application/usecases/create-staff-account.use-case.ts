import type { CreateStaffAccountActor, CreateStaffAccountInput } from '../ports/create-staff-account.input.js';
import { PermissionDeniedError } from '../errors/permission-denied.error.js';
import type { PasswordHasher } from '../ports/password-hasher.js';
import type { StaffAccountIdentifierNormalizer } from '../ports/staff-account-identifier-normalizer.js';
import type { StaffAccountRepository, CreatedStaffAccount } from '../ports/staff-account.repository.js';
import type { StaffAuthorizationRepository } from '../ports/staff-authorization.repository.js';
import { validateCreateStaffAccountInput } from '../validation/validate-create-staff-account.input.js';
import type { RequireStaffPermissionUseCase } from './require-staff-permission.use-case.js';
import type { StaffAssignment } from '../validation/staff-assignment.js';
import { InvalidStaffAccountInputError } from '../errors/invalid-staff-account-input.error.js';

const isId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);

export class CreateStaffAccountUseCase {
  constructor(
    private readonly accounts: StaffAccountRepository,
    private readonly authorization: Pick<StaffAuthorizationRepository, 'findPrincipal'>,
    private readonly permissions: Pick<RequireStaffPermissionUseCase, 'execute'>,
    private readonly passwordHasher: PasswordHasher,
    private readonly identifiers: StaffAccountIdentifierNormalizer,
    private readonly verifyCatalog?: (facilityId:string, header:string|undefined, assignment:StaffAssignment)=>Promise<void>,
  ) {}

  async execute(
    actor: CreateStaffAccountActor,
    input: CreateStaffAccountInput,
  ): Promise<CreatedStaffAccount> {
    // Actor phải được HTTP middleware xác thực trước khi gọi use case.
    if (!actor || !isId(actor.accountId)) throw new PermissionDeniedError();
    if (actor.correlationId !== undefined &&
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(actor.correlationId)) {
      throw new Error('Context correlationId không hợp lệ');
    }
    const actorAccountId = actor.accountId;
    const principal = await this.authorization.findPrincipal(actorAccountId);

    if (
      !principal ||
      principal.accountId !== actorAccountId ||
      principal.accountType !== 'STAFF' ||
      principal.accountStatus !== 'ACTIVE' ||
      principal.staffStatus !== 'ACTIVE' ||
      principal.staffAccountId !== actorAccountId ||
      !isId(principal.staffId) ||
      !isId(principal.facilityId)
    ) {
      throw new PermissionDeniedError();
    }

    const actorStaffId = principal.staffId;
    const facilityId = principal.facilityId;
    // Permission và phạm vi do backend chọn; không nhận từ form.
    await this.permissions.execute({
      accountId: actorAccountId,
      permission: 'iam.staff.create',
      scope: { type: 'FACILITY', facilityId },
    });

    const data = validateCreateStaffAccountInput(input, this.identifiers);
    if (data.departmentId !== undefined) {
      if(!this.verifyCatalog)throw new InvalidStaffAccountInputError('body','Chưa cấu hình xác minh danh mục S2');
      await this.verifyCatalog(facilityId,actor.authorizationHeader,{departmentId:data.departmentId,specialtyIds:data.specialtyIds??[],licenseNo:data.licenseNo??null});
    }
    const passwordHash = await this.passwordHasher.hash(data.password);
    if (typeof passwordHash !== 'string' || passwordHash.length === 0) {
      throw new Error('PasswordHasher không trả về hash hợp lệ');
    }

    // Repository ở bước sau phải kiểm tra lại quyền/phạm vi khi ghi transaction;
    // quyết định trước lúc hash không phải khóa giữ quyền đến khi commit.
    const created = await this.accounts.createPendingWithStaff({
      actorAccountId,
            ...(actor.correlationId === undefined ? {} : { correlationId: actor.correlationId }),
      actorStaffId,
      facilityId,
      staffCode: data.staffCode,
      fullName: data.fullName,
      jobType: data.jobType,
      phone: data.phone,
      email: data.email,
      passwordHash,
      ...(data.departmentId === undefined ? {} : {departmentId:data.departmentId,specialtyIds:data.specialtyIds??[],licenseNo:data.licenseNo??null}),
    });

    // Chỉ xuất các trường thuộc hợp đồng, không phát tán dữ liệu thừa từ adapter.
    return {
      accountId: created.accountId,
      staffId: created.staffId,
      facilityId: created.facilityId,
      staffCode: created.staffCode,
      accountType: created.accountType,
      accountStatus: created.accountStatus,
      staffStatus: created.staffStatus,
    };
  }
}
