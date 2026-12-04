import { randomUUID } from 'node:crypto';
import { reserveBusinessCode } from './business-code.js';
import { mongo, Types } from 'mongoose';
import { PermissionDeniedError } from '../../../../application/errors/permission-denied.error.js';
import { StaffAccountConflictError } from '../../../../application/errors/staff-account-conflict.error.js';
import type {
  CreatedStaffAccount,
  CreatePendingStaffAccountInput,
  StaffAccountRepository,
} from '../../../../application/ports/staff-account.repository.js';
import { UserAccount as UserAccountModel } from '../models/user-account.model.js';
import { StaffModel } from '../models/staff.model.js';
import { RoleModel } from '../models/roles.model.js';
import { RoleAssignmentModel } from '../models/role-assignment.model.js';
import { acquireStaffCreateAuthority } from './acquire-staff-create-authority.js';
import { assertStaffAccountIndexes } from './staff-account-indexes.js';

type WriteTarget = 'account' | 'staff' | null;
const isId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);

function isExactKey(pattern: unknown, expected: Record<string, number>): boolean {
  if (!pattern || typeof pattern !== 'object') return false;
  const entries = Object.entries(pattern);
  return entries.length === Object.keys(expected).length &&
    entries.every(([key, value]) => expected[key] === value);
}

// Không xem mọi lỗi 11000 là trùng phone. Xét cả collection đang insert và keyPattern.
function translateConflict(error: unknown, target: WriteTarget): never {
  if (error instanceof mongo.MongoServerError && error.code === 11000) {
    if (target === 'account' && isExactKey(error['keyPattern'], { phone: 1 })) {
      throw new StaffAccountConflictError('phone');
    }
    if (target === 'account' && isExactKey(error['keyPattern'], { email: 1 })) {
      throw new StaffAccountConflictError('email');
    }
    if (target === 'staff' && isExactKey(error['keyPattern'], { facilityId: 1, staffCode: 1 })) {
      throw new StaffAccountConflictError('staffCode');
    }
  }
  throw error;
}

export class MongoStaffAccountRepository implements StaffAccountRepository {
  async createPendingWithStaff(input: CreatePendingStaffAccountInput): Promise<CreatedStaffAccount> {
    if (![input.actorAccountId, input.actorStaffId, input.facilityId].every(isId)) {
      throw new PermissionDeniedError();
    }
    if (input.correlationId !== undefined &&
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(input.correlationId)) {
      throw new Error('Context correlationId không hợp lệ');
    }
    const connection = UserAccountModel.db;
    const db = connection.db;
    if (!db) throw new Error('S1 chưa kết nối MongoDB');
    if ([StaffModel, RoleModel, RoleAssignmentModel].some(model => model.db !== connection)) {
      throw new Error('Các model IAM phải dùng cùng connection của S1');
    }
    await assertStaffAccountIndexes(db);

    const actorAccountId = new Types.ObjectId(input.actorAccountId);
    const actorStaffId = new Types.ObjectId(input.actorStaffId);
    const facilityId = new Types.ObjectId(input.facilityId);
    const staffCode=input.staffCode||await reserveBusinessCode(db,facilityId,'staff','staffCode','STF');
    const accountId = new Types.ObjectId();
    const staffId = new Types.ObjectId();
    const auditId = new Types.ObjectId();
    // HTTP truyền ID do server tạo; entrypoint nội bộ chưa có context dùng UUID mới.
    const correlationId = input.correlationId ?? randomUUID();
    let writeTarget: WriteTarget = null;
    const session = await connection.startSession();
    try {
      return await session.withTransaction(async () => {
        // Callback có thể được driver chạy lại. Không gửi SMS/email tại đây.
        writeTarget = null;
        const authority = await acquireStaffCreateAuthority(
          { actorAccountId, actorStaffId, facilityId }, session,
        );

        writeTarget = 'account';
        await new UserAccountModel({
          _id: accountId,
          phone: input.phone,
          ...(input.email === null ? {} : { email: input.email }),
          // Schema đang có tên field password; giá trị được lưu là HASH.
          password: input.passwordHash,
          accountType: 'STAFF', staffId,
          status: 'PENDING', verifiedAt: null,
          failedLoginCount: 0, lockedUntil: null, tokenVersion: 0,
        }).save({ session });

        writeTarget = 'staff';
        await new StaffModel({
          _id: staffId, facilityId,
          staffCode, fullName: input.fullName,
          userAccountId: accountId, jobType: input.jobType,
          departmentId: input.departmentId ? new Types.ObjectId(input.departmentId) : null, specialtyIds: (input.specialtyIds??[]).map(id=>new Types.ObjectId(id)), licenseNo: input.licenseNo??null,
          contact: { phone: input.phone, email: input.email },
          status: 'ACTIVE',
          // normalizedName được hook pre('validate') của StaffModel tạo.
        }).save({ session });

        writeTarget = null;
        const now = new Date();
        // Cùng database + cùng session. Chỉ insert một payload cố định theo INF-01.
        await db.collection('audit_events').insertOne({
          _id: auditId, facilityId, actorId: actorAccountId,
          actorRoleSnapshot: authority.roleCode,
          action: 'IAM_STAFF_ACCOUNT_CREATED', targetType: 'USER_ACCOUNT',
          targetId: accountId.toHexString(), outcome: 'SUCCESS', reason: null,
          correlationId, occurredAt: now, createdAt: now,
          metadata: {
            actorStaffId: actorStaffId.toHexString(), staffId: staffId.toHexString(),
            authorizationRoleId: authority.roleId.toHexString(),
            authorizationAssignmentId: authority.assignmentId.toHexString(),
            accountStatus: 'PENDING', staffStatus: 'ACTIVE',
            policyVersion: 'iam.staff.create.v1',
          },
        }, { session });

        return {
          accountId: accountId.toHexString(), staffId: staffId.toHexString(),
          facilityId: facilityId.toHexString(), staffCode,
          accountType: 'STAFF', accountStatus: 'PENDING', staffStatus: 'ACTIVE',
        };
      }, {
        readPreference: 'primary', readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' }, maxCommitTimeMS: 10_000,
      });
    } catch (error: unknown) {
      // Để driver hoàn tất xử lý retry/abort trước khi đổi lỗi nghiệp vụ.
      translateConflict(error, writeTarget);
    } finally {
      await session.endSession();
    }
  }
}
