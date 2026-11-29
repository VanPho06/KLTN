import mongoose, { Types } from 'mongoose';

import type {
  InferSchemaType,
  QueryFilter,
} from 'mongoose';

import type {
  PhoneVerificationAttempt,
  PhoneVerificationRepository,
} from '../../../../application/ports/phone-verification.repository.js';

import {
  OtpChallengeModel,
} from '../models/otp-challenges.model.js';

import {
  UserAccount as UserAccountModel,
} from '../models/user-account.model.js';

type OtpChallengeRecord =
  InferSchemaType<typeof OtpChallengeModel.schema>;

// Lỗi nội bộ dùng để yêu cầu transaction rollback.
class AccountActivationRejectedError extends Error {}

export class MongoPhoneVerificationRepository
  implements PhoneVerificationRepository
{
  private activeChallengeFilter(
    attempt: PhoneVerificationAttempt,
  ): QueryFilter<OtpChallengeRecord> {
    return {
      _id: new Types.ObjectId(attempt.challengeId),

      accountId: new Types.ObjectId(attempt.accountId),
      accountTokenVersion: attempt.expectedAccountTokenVersion,
      targetType: 'PHONE',
      targetNormalized: attempt.phone,
      purpose: 'VERIFY_ACCOUNT',

      codeHash: attempt.expectedCodeHash,

      usedAt: null,
      invalidatedAt: null,
      deliveryStatus: 'SENT',
      $expr: {
        $and: [
          {
            $gt: ['$expiresAt', '$$NOW'],
          },
          {
            $lt: ['$attempts', '$maxAttempts'],
          },
        ],
      },
    };
  }

  async recordFailedAttempt(
    attempt: PhoneVerificationAttempt,
  ): Promise<void> {
    await OtpChallengeModel.updateOne(
      this.activeChallengeFilter(attempt),

      {
        $inc: {
          attempts: 1,
        },
      },
    ).exec();
  }

  async consumeAndActivateAccount(
    attempt: PhoneVerificationAttempt,
  ): Promise<boolean> {
    try {
      return await mongoose.connection.transaction(
        async (session) => {
          const consumed = await OtpChallengeModel.updateOne(
            this.activeChallengeFilter(attempt),

            {
              $currentDate: {
                usedAt: true,
              },
            },

            {
              session,
            },
          ).exec();

          if (consumed.modifiedCount !== 1) {
            return false;
          }

          const activated = await UserAccountModel.updateOne(
            {
              _id: new Types.ObjectId(attempt.accountId),

              phone: attempt.phone,

              accountType: 'PATIENT',

              status: 'PENDING',

              tokenVersion: attempt.expectedAccountTokenVersion,
            },

            {
              $set: {
                status: 'ACTIVE',
              },

              $currentDate: {
                verifiedAt: true,
              },

              $inc: {
                version: 1,
              },
            },

            {
              session,
              runValidators: true,
            },
          ).exec();

          if (activated.modifiedCount !== 1) {
            throw new AccountActivationRejectedError();
          }

          return true;
        },

        {
          readPreference: 'primary',

          readConcern: {
            level: 'snapshot',
          },

          writeConcern: {
            w: 'majority',
          },
        },
      );
    } catch (error: unknown) {
      if (error instanceof AccountActivationRejectedError) {
        return false;
      }

      throw error;
    }
  }
}