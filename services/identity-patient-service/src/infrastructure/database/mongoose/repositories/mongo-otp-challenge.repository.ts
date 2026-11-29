
import mongoose, { isObjectIdOrHexString, Types } from 'mongoose';
import type { OtpChallengeRepository, CreateOtpChallengeInput, OtpChallengeData } from '../../../../application/ports/otp-challenge.repository.js';
import { OtpChallengeModel } from '../models/otp-challenges.model.js';
import {
    UserAccount as UserAccountModel
} from '../models/user-account.model.js';
class OtpPublicationRejectedError extends Error { }
export class MongoOtpChallengeRepository implements OtpChallengeRepository {
    async markDeliverySent(
        challengeId: string,
    ): Promise<boolean> {

        try {
            return await mongoose.connection.transaction(
                async (session) => {

                    // 1. Đọc OTP đang chờ hoàn tất phát hành.
                    const challenge = await OtpChallengeModel
                        .findOne({
                            _id: new Types.ObjectId(challengeId),

                            targetType: 'PHONE',

                            purpose: 'VERIFY_ACCOUNT',

                            deliveryStatus: 'PENDING',

                            usedAt: null,

                            invalidatedAt: null,

                            $expr: {
                                $gt: ['$expiresAt', '$$NOW'],
                            },
                        })
                        .session(session)
                        .lean()
                        .exec();

                    // 2. Kiểm tra Challenge.
                    if (
                        !challenge ||
                        !challenge.accountId ||
                        typeof challenge.accountTokenVersion !== 'number' ||
                        !Number.isSafeInteger(
                            challenge.accountTokenVersion
                        ) ||
                        challenge.accountTokenVersion < 0
                    ) {
                        return false;
                    }

                    // 3. Đồng bộ các transaction phát hành OTP
                    // thông qua document tài khoản.
                    const accountGuard =
                        await UserAccountModel.updateOne(
                            {
                                _id: challenge.accountId,

                                phone: challenge.targetNormalized,

                                accountType: 'PATIENT',

                                status: 'PENDING',

                                tokenVersion:
                                    challenge.accountTokenVersion,
                            },
                            {
                                $inc: {
                                    version: 1,
                                },
                            },
                            {
                                session,
                            },
                        ).exec();

                    if (accountGuard.modifiedCount !== 1) {
                        throw new OtpPublicationRejectedError();
                    }

                    // 4. Chuyển OTP mới sang SENT.
                    const published =
                        await OtpChallengeModel.updateOne(
                            {
                                _id: challenge._id,

                                accountId: challenge.accountId,

                                accountTokenVersion:
                                    challenge.accountTokenVersion,

                                targetType: 'PHONE',

                                purpose: 'VERIFY_ACCOUNT',

                                deliveryStatus: 'PENDING',

                                usedAt: null,

                                invalidatedAt: null,

                                $expr: {
                                    $gt: ['$expiresAt', '$$NOW'],
                                },
                            },
                            {
                                $set: {
                                    deliveryStatus: 'SENT',
                                },
                            },
                            {
                                session,
                            },
                        ).exec();

                    if (published.modifiedCount !== 1) {
                        throw new OtpPublicationRejectedError();
                    }

                    // 5. Vô hiệu hóa các OTP khác chưa sử dụng
                    // của cùng tài khoản và cùng mục đích.
                    await OtpChallengeModel.updateMany(
                        {
                            _id: {
                                $ne: challenge._id,
                            },

                            accountId: challenge.accountId,

                            targetType: 'PHONE',

                            purpose: 'VERIFY_ACCOUNT',

                            usedAt: null,

                            invalidatedAt: null,
                        },
                        {
                            $currentDate: {
                                invalidatedAt: true,
                            },
                        },
                        {
                            session,
                        },
                    ).exec();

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

            if (
                error instanceof OtpPublicationRejectedError
            ) {
                return false;
            }

            throw error;
        }
    }
    async markDeliveryFailed(
        challengeId: string
    ): Promise<boolean> {

        const result = await OtpChallengeModel.updateOne(
            {
                _id: new Types.ObjectId(challengeId),

                purpose: 'VERIFY_ACCOUNT',

                deliveryStatus: 'PENDING',

                usedAt: null,
            },
            {
                $set: {
                    deliveryStatus: 'FAILED',
                },

                $currentDate: {
                    invalidatedAt: true,
                },
            },
        ).exec();

        return result.modifiedCount === 1;
    }
    async invalidateUnusedByAccountId(
        accountId: string,
    ): Promise<boolean> {
        const result = await OtpChallengeModel.updateOne(
            {
                accountId,
                usedAt: null,
                purpose: 'VERIFY_ACCOUNT',
            },
            {
                $set: {
                    usedAt: new Date(),
                },
            },
        );

        return result.modifiedCount === 1;
    }
    generateId(): string {
        return new Types.ObjectId().toHexString();
    }
    async create(input: CreateOtpChallengeInput): Promise<void> {
        await OtpChallengeModel.create({
            _id: new Types.ObjectId(input.challengeId),
            accountId: new Types.ObjectId(input.accountId),
            accountTokenVersion: input.accountTokenVersion,
            targetType: input.targetType,
            targetNormalized: input.targetNormalized,
            purpose: input.purpose,
            codeHash: input.codeHash,
            maxAttempts: input.maxAttempts,
            expiresAt: input.expiresAt,
            attempts: 0,
            usedAt: null,
            deliveryStatus: 'PENDING',
        })

    }
    async findById(challengeId: string): Promise<OtpChallengeData | null> {
        if (!isObjectIdOrHexString(challengeId)) {
            return null;
        }
        const doc = await OtpChallengeModel.findById(challengeId).select('+codeHash').lean().exec();
        if (!doc || !doc.accountId) return null;
        const accountTokenVersion = doc.accountTokenVersion;
        if (
            typeof accountTokenVersion !== 'number' ||
            !Number.isSafeInteger(accountTokenVersion) ||
            accountTokenVersion < 0
        ) {
            return null;
        }
        return {
            challengeId: doc._id.toHexString(),
            accountId: doc.accountId.toHexString(),
            accountTokenVersion: accountTokenVersion,
            targetType: doc.targetType,
            targetNormalized: doc.targetNormalized,
            purpose: doc.purpose,
            codeHash: doc.codeHash,
            attempts: doc.attempts,
            maxAttempts: doc.maxAttempts,
            expiresAt: doc.expiresAt,
            usedAt: doc.usedAt ?? null,
            createdAt: doc.createdAt,
            deliveryStatus: doc.deliveryStatus
        };
    }

}