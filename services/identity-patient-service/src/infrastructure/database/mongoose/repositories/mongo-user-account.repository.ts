import type { UserAccountRepository, PasswordAttempt, PasswordLoginPolicy, CreatePatientAccountInput, CreatePatientAccount } from '../../../../application/ports/user-account.repository.js'
import type { InferSchemaType, QueryFilter } from 'mongoose';
import { mongo } from 'mongoose';
import { PhoneAlreadyRegisteredError } from '../../../../application/errors/phone-already-registered.error.js';
import { UserAccount as DomainUserAccount } from
  '../../../../domain/entities/user-account.entity.js';

import { UserAccount as UserAccountModel } from
  '../../../database/mongoose/models/user-account.model.js';
type UserAccountRecord = InferSchemaType<typeof UserAccountModel.schema>;
export class MongoUserAccountRepository
  implements UserAccountRepository {

  //@overide
  findByEmail(email: string): Promise<DomainUserAccount | null> {
    return this.findByField({ email });
  }
  //@overide
  findByPhone(phone: string): Promise<DomainUserAccount | null> {
    return this.findByField({ phone });
  }
  //@overide
  async recordFailedPasswordAttempt(
    attempt: PasswordAttempt,
    policy: PasswordLoginPolicy,
  ): Promise<boolean> {
    const result = await UserAccountModel.updateOne(
      this.eligiblePasswordAttemptFilter(attempt),
      [
        {
          $set: {
            failedLoginCount: {
              $cond: [
                {
                  $and: [
                    {
                      $ne: [
                        { $ifNull: ['$lockedUntil', null] },
                        null,
                      ],
                    },
                    { $lte: ['$lockedUntil', '$$NOW'] },
                  ],
                },

                // Vừa hết khóa: đây là lần sai đầu tiên của đợt mới.
                1,

                // Đang đếm bình thường: tăng thêm một lần.
                {
                  $add: [
                    { $ifNull: ['$failedLoginCount', 0] },
                    1,
                  ],
                },
              ],
            },
          },
        },
        {
          $set: {
            lockedUntil: {
              $cond: [
                {
                  $gte: [
                    '$failedLoginCount',
                    policy.maxFailedAttempts,
                  ],
                },
                { $add: ['$$NOW', policy.lockDurationMs] },
                null,
              ],
            },
            version: {
              $add: [{ $ifNull: ['$version', 0] }, 1],
            },
            updatedAt: '$$NOW',
          },
        },
      ],
      {
        updatePipeline: true,
        timestamps: false,
      },
    ).exec();

    return result.modifiedCount === 1;
  }
  //@overide
  async recordSuccessfulPasswordAttempt(
    attempt: PasswordAttempt,
  ): Promise<boolean> {
    const result = await UserAccountModel.updateOne(
      this.eligiblePasswordAttemptFilter(attempt),
      {
        $set: {
          failedLoginCount: 0,
          lockedUntil: null,
        },
        $inc: {
          version: 1,
        },
        $currentDate: {
          updatedAt: true,
        },
      },
      {
        timestamps: false,
      },
    ).exec();

    return result.modifiedCount === 1;
  }

  private async findByField(
    filter: { email: string } | { phone: string },
  ): Promise<DomainUserAccount | null> {
    const records = await UserAccountModel
      .find(filter)
      .select('+password')
      .limit(2)
      .exec();

    if (records.length > 1) {
      throw new Error('Có nhiều tài khoản cùng định danh đăng nhập');
    }

    const record = records[0];

    if (!record) {
      return null;
    }

    const { accountType, status } = record;

    if (
      accountType !== 'PATIENT' &&
      accountType !== 'STAFF' &&
      accountType !== 'SYSTEM'
    ) {
      throw new Error('Loại tài khoản trong dữ liệu không hợp lệ');
    }

    if (
      status !== 'PENDING' &&
      status !== 'ACTIVE' &&
      status !== 'LOCKED' &&
      status !== 'DISABLED'
    ) {
      throw new Error('Trạng thái tài khoản trong dữ liệu không hợp lệ');
    }

    return new DomainUserAccount({
      id: record._id.toString(),
      passwordHash: record.password ?? null,
      type: accountType,
      status,
      tokenVersion: record.tokenVersion,
      failedLoginCount: record.failedLoginCount ?? 0,
      lockedUntil: record.lockedUntil ?? null,
      mustChangePassword: record.mustChangePassword === true,
      temporaryPasswordExpiresAt: record.temporaryPasswordExpiresAt ?? null,
    });
  }
  //@overide
 async createPendingPatientAccount(
  input: CreatePatientAccountInput,
): Promise<CreatePatientAccount> {
  try {
    const recordfind = await this.findByField({
      phone: input.phone,
    });

    // NHÁNH 1: Chưa có tài khoản → tạo mới.
    if (!recordfind) {
      const createdRecord = await UserAccountModel.create({
        phone: input.phone,
        password: input.passwordHash,
        accountType: 'PATIENT',
        status: 'PENDING',
        verifiedAt: null,
        failedLoginCount: 0,
        tokenVersion: 0,
        lockedUntil: null,
      });

      return {
        accountId: createdRecord._id.toString(),
        accountType: 'PATIENT',
        status: 'PENDING',
        tokenVersion: createdRecord.tokenVersion,
      };
    }

    // NHÁNH 2: Có tài khoản nhưng không còn chờ xác thực.
    if (recordfind.status !== 'PENDING') {
      throw new PhoneAlreadyRegisteredError();
    }

    // NHÁNH 3: Có tài khoản đang chờ xác thực.
    // Kiểm tra lại đầy đủ điều kiện ngay khi cập nhật.
    const updatedRecord = await UserAccountModel.findOneAndUpdate(
      {
        _id: recordfind.id,
        phone: input.phone,
        accountType: 'PATIENT',
        status: 'PENDING',
        verifiedAt: null,
      },
      {
        $set: {
          password: input.passwordHash,
        },
        $inc: {
          tokenVersion: 1,
          version: 1,
        },
      },
      {
        returnDocument: 'after',
        runValidators: true,
      },
    ).exec();

    if (!updatedRecord) {
      throw new PhoneAlreadyRegisteredError();
    }

    return {
      accountId: updatedRecord._id.toString(),
      accountType: 'PATIENT',
      status: 'PENDING',
      tokenVersion: updatedRecord.tokenVersion,
    };
  } catch (error: unknown) {
    // Vẫn cần xử lý trường hợp hai request
    // đồng thời tìm thấy "chưa có" rồi cùng tạo.
    if (
      error instanceof mongo.MongoServerError &&
      error.code === 11000 &&
      error.keyPattern?.phone === 1
    ) {
      throw new PhoneAlreadyRegisteredError();
    }

    throw error;
  }
}

  private eligiblePasswordAttemptFilter(
    attempt: PasswordAttempt,
  ): QueryFilter<UserAccountRecord> {
    return {
      _id: attempt.accountId,
      password: attempt.expectedPasswordHash,
      tokenVersion: attempt.expectedTokenVersion,
      status: 'ACTIVE',
      accountType: {
        $in: ['PATIENT', 'STAFF'],
      },
      $expr: {
        $and: [
          { $lte: [{ $ifNull: ['$lockedUntil', new Date(0)] }, '$$NOW'] },
          { $or: [
            { $eq: [{ $ifNull: ['$mustChangePassword', false] }, false] },
            { $and: [{ $eq: ['$mustChangePassword', true] }, { $eq: ['$accountType', 'STAFF'] }, { $eq: [{ $type: '$temporaryPasswordExpiresAt' }, 'date'] }, { $gt: ['$temporaryPasswordExpiresAt', '$$NOW'] }] }
          ] }
        ],
      },
    };
  }
}
