import { RefreshSessionRotationRepository, RefreshSessionSnapshot, RotateRefreshSessionInput } from "../../../../application/ports/refresh-session-rotation.repository.js";
import { RefreshSessionModel } from "../models/refresh-session.model.js";
import { UserAccount as UserAccountModel } from "../models/user-account.model.js";
import mongoose, { Types } from 'mongoose';

class RotationRejectedError extends Error {}

export class MongoRefreshSessionRotationRepository implements RefreshSessionRotationRepository {
    async findActiveByTokenHash(hash: string): Promise<RefreshSessionSnapshot | null> {
        const session = await RefreshSessionModel.findOne({
            tokenHash: hash,
            revokedAt: null,
            $expr: { $gt: ['$expiresAt', '$$NOW'] },
        })
            .select('accountId tokenVersion expiresAt')
            .lean()
            .exec();
        if (!session || !Number.isSafeInteger(session.tokenVersion)) {
            return null;
        }
        const account = await UserAccountModel.findOne({
            _id: session.accountId,
            status: 'ACTIVE',
            mustChangePassword: { $ne: true },
            tokenVersion: session.tokenVersion,
            accountType: { $in: ['PATIENT', 'STAFF'] },
        }).select('accountType')
            .lean()
            .exec();
        if (!account || (account.accountType !== 'PATIENT' && account.accountType !== 'STAFF')) {
            return null;
        }
        return {
            sessionId: session._id.toString(),
            accountId: session.accountId.toString(),
            accountType: account.accountType,
            tokenVersion: session.tokenVersion,
            expiresAt: session.expiresAt,
        };
    }

    //Chạy transaction update cả 2 account và session
    //Đảm bảo cả 2 thành công update hoặc cả 2 rollback nếu lỗi.
    async rotateIfActive(input: RotateRefreshSessionInput): Promise<boolean> {
    try {
      return await mongoose.connection.transaction(async (transactionSession) => {
        // Ghi có điều kiện vào tài khoản để xung đột với thao tác khóa/đổi
        // tokenVersion đồng thời. version là versionKey của model hiện có.
        // Không tăng tokenVersion: tăng nó sẽ vô hiệu hóa những phiên khác.
        const accountWrite = await UserAccountModel.updateOne(
          {
            _id: new Types.ObjectId(input.accountId),
            status: 'ACTIVE',
            mustChangePassword: { $ne: true },
            accountType: input.accountType,
            tokenVersion: input.expectedTokenVersion,
          },
          { $inc: { version: 1 } },
          { session: transactionSession, timestamps: false },
        ).exec();

        if (accountWrite.matchedCount !== 1) {
          throw new RotationRejectedError();
        }

        const sessionWrite = await RefreshSessionModel.updateOne(
          {
            _id: new Types.ObjectId(input.sessionId),
            accountId: new Types.ObjectId(input.accountId),
            tokenHash: input.expectedTokenHash,
            tokenVersion: input.expectedTokenVersion,
            revokedAt: null,
            $expr: { $gt: ['$expiresAt', '$$NOW'] },
          },
          {
            $set: { tokenHash: input.nextTokenHash },
            $inc: { version: 1 },
          },
          { session: transactionSession, runValidators: true },
        ).exec();

        if (sessionWrite.modifiedCount !== 1) {
          // Phải throw để rollback cả thay đổi version của tài khoản.
          throw new RotationRejectedError();
        }

        return true;
      }, {
        readPreference: 'primary',
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
      });
    } catch (error: unknown) {
      if (error instanceof RotationRejectedError) {
        return false;
      }
      // Lỗi DB không được biến thành "phiên không hợp lệ".
      throw error;
    }
  }

}