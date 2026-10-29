import { Types } from 'mongoose';
import type {
  PrepareStaffActivationInput, StaffActivationRequestRepository,
} from '../../../../application/ports/request-staff-activation.port.js';
import { UserAccount as UserAccountModel } from '../models/user-account.model.js';
import { StaffModel } from '../models/staff.model.js';
import { OtpChallengeModel } from '../models/otp-challenges.model.js';

const PURPOSE = 'ACTIVATE_STAFF';
class PreparationRejected extends Error {}

export class MongoStaffActivationRequestRepository implements StaffActivationRequestRepository {
  constructor() {
    if (StaffModel.db !== UserAccountModel.db || OtpChallengeModel.db !== UserAccountModel.db) {
      throw new Error('Account, staff và OTP phải dùng chung connection của S1');
    }
  }

  async prepare(input: PrepareStaffActivationInput): Promise<boolean> {
    if (!/^[a-f0-9]{24}$/i.test(input.challengeId) || !/^0\d{9}$/.test(input.phone) ||
        !/^[a-f0-9]{64}$/i.test(input.codeHash) ||
        !(input.expiresAt instanceof Date) || !Number.isFinite(input.expiresAt.getTime()) ||
        input.expiresAt.getTime() <= Date.now() ||
        !Number.isSafeInteger(input.maxAttempts) || input.maxAttempts < 1 ||
        !input.requestId.trim() || input.requestId.length > 128) {
      throw new Error('Dữ liệu tạo OTP nhân viên không đúng hợp đồng');
    }
    const connection = UserAccountModel.db;
    const db = connection.db;
    if (!db || connection.readyState !== 1) throw new Error('S1 chưa kết nối MongoDB');
    const challengeId = new Types.ObjectId(input.challengeId);
    const auditId = new Types.ObjectId();
    try {
      return await connection.transaction<boolean>(async session => {
        const account = await UserAccountModel.findOne({
          phone: input.phone, accountType: 'STAFF', status: 'PENDING', verifiedAt: null,
        }).session(session).lean().exec();
        if (!account || !(account.staffId instanceof Types.ObjectId) ||
            !Number.isSafeInteger(account.tokenVersion) || account.tokenVersion < 0 ||
            account.tokenVersion >= Number.MAX_SAFE_INTEGER) return false;

        const staff = await StaffModel.findOne({
          _id: account.staffId, userAccountId: account._id, status: 'ACTIVE',
        }).session(session).lean().exec();
        if (!staff || !(staff.facilityId instanceof Types.ObjectId)) return false;

        // Cùng thứ tự ghi account -> staff -> OTP như luồng xác nhận kích hoạt.
        // Ghi thật để hai yêu cầu gửi lại/kích hoạt đồng thời cạnh tranh trên DB.
        const guardedAccount = await UserAccountModel.updateOne({
          _id: account._id, staffId: staff._id, phone: input.phone,
          accountType: 'STAFF', status: 'PENDING', verifiedAt: null,
          tokenVersion: account.tokenVersion,
        }, { $inc: { version: 1 } }, { session, timestamps: false }).exec();
        if (guardedAccount.matchedCount !== 1 || guardedAccount.modifiedCount !== 1) throw new PreparationRejected();
        const guardedStaff = await StaffModel.updateOne({
          _id: staff._id, userAccountId: account._id, facilityId: staff.facilityId, status: 'ACTIVE',
        }, { $inc: { version: 1 } }, { session, timestamps: false }).exec();
        if (guardedStaff.matchedCount !== 1 || guardedStaff.modifiedCount !== 1) throw new PreparationRejected();

        // Mã cũ mất hiệu lực ngay khi yêu cầu mới được tạo, kể cả SMS mới gửi lỗi.
        await OtpChallengeModel.updateMany({
          accountId: account._id, purpose: PURPOSE, targetType: 'PHONE',
          usedAt: null, invalidatedAt: null,
        }, { $currentDate: { invalidatedAt: true } }, { session }).exec();

        await OtpChallengeModel.create([{
          _id: challengeId, targetType: 'PHONE', targetNormalized: input.phone,
          purpose: PURPOSE, accountId: account._id, staffId: staff._id,
          facilityId: staff.facilityId, accountTokenVersion: account.tokenVersion,
          codeHash: input.codeHash, attempts: 0, maxAttempts: input.maxAttempts,
          expiresAt: input.expiresAt, usedAt: null, invalidatedAt: null, deliveryStatus: 'PENDING',
        }], { session });

        const now = new Date();
        await db.collection('audit_events').insertOne({
          _id: auditId, facilityId: staff.facilityId, actorId: null, actorRoleSnapshot: null,
          action: 'IAM_STAFF_ACTIVATION_REQUESTED', targetType: 'USER_ACCOUNT',
          targetId: account._id.toHexString(), outcome: 'SUCCESS', reason: null,
          correlationId: input.requestId, occurredAt: now, createdAt: now,
          metadata: { challengeId: input.challengeId, policyVersion: 'iam.staff.activation.v1' },
        }, { session });
        return true;
      }, {
        readPreference: 'primary', readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' }, maxCommitTimeMS: 10_000,
      });
    } catch (error: unknown) {
      if (error instanceof PreparationRejected) return false;
      throw error;
    }
  }

  async markDelivered(challengeId: string): Promise<boolean> {
    const result = await OtpChallengeModel.updateOne({
      _id: new Types.ObjectId(challengeId), purpose: PURPOSE, targetType: 'PHONE',
      deliveryStatus: 'PENDING', usedAt: { $type: 'null' }, invalidatedAt: { $type: 'null' },
      expiresAt: { $type: 'date' }, $expr: { $gt: ['$expiresAt', '$$NOW'] },
    }, { $set: { deliveryStatus: 'SENT' } }, { runValidators: true }).exec();
    return result.matchedCount === 1 && result.modifiedCount === 1;
  }

  async markFailed(challengeId: string): Promise<void> {
    await OtpChallengeModel.updateOne({
      _id: new Types.ObjectId(challengeId), purpose: PURPOSE, targetType: 'PHONE',
      deliveryStatus: 'PENDING', usedAt: { $type: 'null' },
    }, { $set: { deliveryStatus: 'FAILED' }, $currentDate: { invalidatedAt: true } }).exec();
  }
}
