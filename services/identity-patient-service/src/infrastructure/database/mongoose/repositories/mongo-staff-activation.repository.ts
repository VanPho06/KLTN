import { Types, type InferSchemaType, type QueryFilter } from 'mongoose';
import type {
  StaffActivationAttempt,
  StaffActivationAttemptResult,
  StaffActivationChallenge,
  StaffActivationRepository,
} from '../../../../application/ports/staff-activation.port.js';
import { UserAccount as UserAccountModel } from '../models/user-account.model.js';
import { StaffModel } from '../models/staff.model.js';
// Tên file theo index.ts bạn đã gửi. Nếu dự án dùng tên khác, sửa import này.
import { OtpChallengeModel } from '../models/otp-challenges.model.js';

type OtpRecord = InferSchemaType<typeof OtpChallengeModel.schema>;
type AccountRecord = InferSchemaType<typeof UserAccountModel.schema>;
type StaffRecord = InferSchemaType<typeof StaffModel.schema>;
const PURPOSE = 'ACTIVATE_STAFF';
const isId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);
const oid = (value: string) => new Types.ObjectId(value);

// Chỉ lỗi kiểm tra ghi này được chuyển thành INVALID. Lỗi DB khác được giữ nguyên.
class ActivationWriteRejected extends Error {}

function liveChallenge(id: string): QueryFilter<OtpRecord> {
  return {
    _id: oid(id), purpose: PURPOSE, targetType: 'PHONE', deliveryStatus: 'SENT',
    usedAt: { $type: 'null' }, invalidatedAt: { $type: 'null' },
    expiresAt: { $type: 'date' },
    $expr: { $and: [
      { $gt: ['$expiresAt', '$$NOW'] },
      { $lt: ['$attempts', '$maxAttempts'] },
    ] },
  };
}

function snapshotIsValid(value: StaffActivationChallenge): boolean {
  return !!value &&
    [value.challengeId, value.accountId, value.staffId, value.facilityId].every(isId) &&
    typeof value.phone === 'string' && value.phone.length > 0 && value.phone.length <= 32 &&
    Number.isSafeInteger(value.accountTokenVersion) && value.accountTokenVersion >= 0 &&
    value.accountTokenVersion < Number.MAX_SAFE_INTEGER &&
    typeof value.codeHash === 'string' && /^[a-f0-9]{64}$/i.test(value.codeHash);
}

function snapshotFrom(record: OtpRecord & { _id: Types.ObjectId }): StaffActivationChallenge | null {
  if (![record._id, record.accountId, record.staffId, record.facilityId]
    .every(value => value instanceof Types.ObjectId)) return null;
  if (!Number.isSafeInteger(record.attempts) || record.attempts < 0 ||
      !Number.isSafeInteger(record.maxAttempts) || record.maxAttempts < 1 ||
      record.attempts >= record.maxAttempts ||
      !(record.expiresAt instanceof Date) || Number.isNaN(record.expiresAt.getTime()) ||
      typeof record.accountTokenVersion !== 'number') return null;

  // Explicit checks cũng giúp TypeScript thu hẹp kiểu optional từ schema dùng chung.
  if (!record.accountId || !record.staffId || !record.facilityId) return null;
  const snapshot: StaffActivationChallenge = {
    challengeId: record._id.toHexString(), accountId: record.accountId.toHexString(),
    staffId: record.staffId.toHexString(), facilityId: record.facilityId.toHexString(),
    phone: record.targetNormalized, accountTokenVersion: record.accountTokenVersion,
    codeHash: record.codeHash,
  };
  return snapshotIsValid(snapshot) ? snapshot : null;
}

function accountFilter(snapshot: StaffActivationChallenge): QueryFilter<AccountRecord> {
  return {
    _id: oid(snapshot.accountId), accountType: 'STAFF', status: 'PENDING',
    staffId: oid(snapshot.staffId), phone: snapshot.phone,
    tokenVersion: snapshot.accountTokenVersion, verifiedAt: null,
  };
}

function staffFilter(snapshot: StaffActivationChallenge): QueryFilter<StaffRecord> {
  return {
    _id: oid(snapshot.staffId), userAccountId: oid(snapshot.accountId),
    facilityId: oid(snapshot.facilityId), status: 'ACTIVE',
  };
}

function boundChallenge(snapshot: StaffActivationChallenge): QueryFilter<OtpRecord> {
  return {
    ...liveChallenge(snapshot.challengeId),
    accountId: oid(snapshot.accountId), staffId: oid(snapshot.staffId),
    facilityId: oid(snapshot.facilityId), targetNormalized: snapshot.phone,
    accountTokenVersion: snapshot.accountTokenVersion, codeHash: snapshot.codeHash,
  };
}

export class MongoStaffActivationRepository implements StaffActivationRepository {
  constructor() {
    const connection = UserAccountModel.db;
    if (StaffModel.db !== connection || OtpChallengeModel.db !== connection) {
      throw new Error('Account, staff và OTP phải dùng cùng connection của S1');
    }
    if (OtpChallengeModel.collection.name !== 'otp_challenges') {
      throw new Error('OTP model phải trỏ tới collection otp_challenges');
    }
    if (UserAccountModel.schema.options.versionKey !== 'version' ||
        StaffModel.schema.options.versionKey !== 'version') {
      throw new Error('Account và staff cần versionKey=version để bảo vệ ghi đồng thời');
    }
    for (const field of ['accountId', 'accountTokenVersion', 'staffId', 'facilityId',
      'deliveryStatus', 'invalidatedAt', 'codeHash', 'attempts', 'maxAttempts', 'usedAt', 'expiresAt']) {
      if (!OtpChallengeModel.schema.path(field)) {
        throw new Error(`OTP schema thiếu field ${field}; hãy ghép phần bổ sung kích hoạt nhân viên`);
      }
    }
    const purposes: unknown = OtpChallengeModel.schema.path('purpose')?.options['enum'];
    if (!Array.isArray(purposes) || !purposes.includes(PURPOSE)) {
      throw new Error('OTP schema chưa có purpose ACTIVATE_STAFF');
    }
  }

  async findUsableChallenge(challengeId: string): Promise<StaffActivationChallenge | null> {
    if (!isId(challengeId)) return null;
    const record = await OtpChallengeModel.findOne(liveChallenge(challengeId))
      .select('+codeHash').lean().exec();
    if (!record) return null;
    const snapshot = snapshotFrom(record);
    if (!snapshot) return null;

    const account = await UserAccountModel.exists(accountFilter(snapshot)).exec();
    if (!account) return null;
    const staff = await StaffModel.exists(staffFilter(snapshot)).exec();
    if (!staff) return null;
    // Đây mới là snapshot đọc; applyAttempt luôn kiểm tra lại khi ghi.
    return snapshot;
  }

  async applyAttempt(input: StaffActivationAttempt): Promise<StaffActivationAttemptResult> {
    if (!snapshotIsValid(input.challenge)) return { kind: 'INVALID' };
    if (typeof input.requestId !== 'string' || !input.requestId.trim() || input.requestId.length > 128) {
      throw new Error('Thiếu hoặc sai requestId của thao tác kích hoạt nhân viên');
    }
    if (input.kind !== 'WRONG_CODE' && input.kind !== 'VERIFIED') {
      throw new Error('Loại lần thử kích hoạt không hợp lệ');
    }
    // Adapter này dùng PasswordHasher bcrypt đã có. Không chấp nhận plaintext.
    if (input.kind === 'VERIFIED' && (typeof input.passwordHash !== 'string' ||
        !/^\$2[aby]\$(?:0[4-9]|[12]\d|3[01])\$[./A-Za-z0-9]{53}$/.test(input.passwordHash))) {
      throw new Error('PasswordHasher phải trả về bcrypt hash hợp lệ');
    }

    const connection = UserAccountModel.db;
    const db = connection.db;
    if (!db || connection.readyState !== 1) throw new Error('S1 chưa kết nối MongoDB');
    const snapshot = input.challenge;
    const auditId = new Types.ObjectId();

    try {
      return await connection.transaction<StaffActivationAttemptResult>(async session => {
        // Mỗi query/write thuộc transaction đều truyền session; thực hiện tuần tự.
        const otpFilter = boundChallenge(snapshot);
        const record = await OtpChallengeModel.findOne(otpFilter)
          .select('+codeHash').session(session).lean().exec();
        if (!record || !snapshotFrom(record)) return { kind: 'INVALID' };

        const pendingAccount = accountFilter(snapshot);
        const activeStaff = staffFilter(snapshot);
        if (!await UserAccountModel.exists(pendingAccount).session(session).exec()) return { kind: 'INVALID' };
        if (!await StaffModel.exists(activeStaff).session(session).exec()) return { kind: 'INVALID' };

        if (input.kind === 'WRONG_CODE') {
          const failed = await OtpChallengeModel.updateOne({
            ...otpFilter, attempts: record.attempts,
          }, { $inc: { attempts: 1 } }, { session }).exec();
          if (failed.matchedCount !== 1 || failed.modifiedCount !== 1) return { kind: 'INVALID' };
          // Không throw ở đây: cần COMMIT bộ đếm sai. Application sẽ throw sau.
          return { kind: record.attempts + 1 >= record.maxAttempts ? 'ATTEMPTS_EXHAUSTED' : 'WRONG_CODE' };
        }

        // Ghi account trước staff, cùng thứ tự như luồng tạo nhân viên.
        const activated = await UserAccountModel.updateOne(pendingAccount, {
          $set: { password: input.passwordHash, status: 'ACTIVE', failedLoginCount: 0, lockedUntil: null },
          $currentDate: { verifiedAt: true },
          $inc: { tokenVersion: 1, version: 1 },
        }, { session, runValidators: true }).exec();
        if (activated.matchedCount !== 1 || activated.modifiedCount !== 1) throw new ActivationWriteRejected();

        // Một lần ghi thật để phát hiện thay đổi staff đồng thời, không chỉ đọc snapshot.
        const guardedStaff = await StaffModel.updateOne(activeStaff,
          { $inc: { version: 1 } }, { session, timestamps: false }).exec();
        if (guardedStaff.matchedCount !== 1 || guardedStaff.modifiedCount !== 1) throw new ActivationWriteRejected();

        // Kiểm tra hạn dùng bằng giờ DB một lần nữa khi thực sự sử dụng OTP.
        const consumed = await OtpChallengeModel.updateOne({
          ...otpFilter, attempts: record.attempts,
        }, { $currentDate: { usedAt: true } }, { session }).exec();
        if (consumed.matchedCount !== 1 || consumed.modifiedCount !== 1) throw new ActivationWriteRejected();

        await OtpChallengeModel.updateMany({
          accountId: oid(snapshot.accountId), purpose: PURPOSE, targetType: 'PHONE',
          _id: { $ne: oid(snapshot.challengeId) }, usedAt: null, invalidatedAt: null,
        }, { $currentDate: { invalidatedAt: true } }, { session }).exec();

        const now = new Date();
        await db.collection('audit_events').insertOne({
          _id: auditId, facilityId: oid(snapshot.facilityId), actorId: oid(snapshot.accountId),
          actorRoleSnapshot: null, action: 'IAM_STAFF_ACCOUNT_ACTIVATED',
          targetType: 'USER_ACCOUNT', targetId: snapshot.accountId, outcome: 'SUCCESS', reason: null,
          correlationId: input.requestId, occurredAt: now, createdAt: now,
          metadata: {
            staffId: snapshot.staffId, challengeId: snapshot.challengeId,
            accountStatusBefore: 'PENDING', accountStatusAfter: 'ACTIVE',
            policyVersion: 'iam.staff.activation.v1',
          },
        }, { session });

        return { kind: 'ACTIVATED' };
      }, {
        readPreference: 'primary', readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' }, maxCommitTimeMS: 10_000,
      });
    } catch (error: unknown) {
      // Chỉ chuyển lỗi điều kiện ghi sau khi driver đã rollback transaction.
      if (error instanceof ActivationWriteRejected) return { kind: 'INVALID' };
      throw error;
    }
  }
}
