
import { isObjectIdOrHexString, Types } from 'mongoose';
import type { OtpChallengeRepository, CreateOtpChallengeInput, OtpChallengeData } from '../../../../application/ports/otp-challenge.repository.js';
import { OtpChallengeModel } from '../models/otp-challenges.model.js';
export class MongoOtpChallengeRepository implements OtpChallengeRepository {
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
            targetType: input.targetType,
            targetNormalized: input.targetNormalized,
            purpose: input.purpose,
            codeHash: input.codeHash,
            maxAttempts: input.maxAttempts,
            expiresAt: input.expiresAt,
            attempts: 0,
            usedAt: null,
        })

    }
    async findById(challengeId: string): Promise<OtpChallengeData | null> {
        if (!isObjectIdOrHexString(challengeId)) {
            return null;
        }
        const doc = await OtpChallengeModel.findById(challengeId).select('+codeHash').lean().exec();
        if (!doc || !doc.accountId) return null;
        return {
            challengeId: doc._id.toHexString(),
            accountId: doc.accountId.toHexString(),
            targetType: doc.targetType,
            targetNormalized: doc.targetNormalized,
            purpose: doc.purpose,
            codeHash: doc.codeHash,
            attempts: doc.attempts,
            maxAttempts: doc.maxAttempts,
            expiresAt: doc.expiresAt,
            usedAt: doc.usedAt ?? null,
            createdAt: doc.createdAt
        };
    }

}