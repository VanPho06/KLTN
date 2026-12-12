import { Types } from 'mongoose';
import { UserAccount as UserAccountModel } from '../models/user-account.model.js';
import { InvalidCredentialsError } from '../../../../application/usecases/verify-credentials.use-case.js';

import type {
  CreateRefreshSessionInput,
  RefreshSessionRepository,
} from '../../../../application/ports/refresh-session.repository.js';

import {
  RefreshSessionModel as RefreshSessionModel,
} from '../models/refresh-session.model.js';

export class MongoRefreshSessionRepository
  implements RefreshSessionRepository
{
  async create(
    input: CreateRefreshSessionInput,
  ): Promise<string> {
    const issuedAt = input.issuedAt.getTime();
    const expiresAt = input.expiresAt.getTime();

    if (
      !Number.isFinite(issuedAt) ||
      !Number.isFinite(expiresAt) ||
      expiresAt <= issuedAt
    ) {
      throw new Error('Thời hạn refresh session không hợp lệ');
    }

    if (!/^[a-f0-9]{64}$/.test(input.tokenHash)) {
      throw new Error('Refresh token hash không hợp lệ');
    }

    return UserAccountModel.db.transaction(async tx => {
    const guard = await UserAccountModel.updateOne({_id:new Types.ObjectId(input.accountId),status:'ACTIVE',accountType:{$in:['STAFF','PATIENT']},tokenVersion:input.tokenVersion,mustChangePassword:{$ne:true}},{$inc:{version:1}},{session:tx,timestamps:false}).exec();
    if(guard.modifiedCount!==1)throw new InvalidCredentialsError();
    const session = new RefreshSessionModel({
  accountId: new Types.ObjectId(input.accountId),

  tokenHash: input.tokenHash,
  tokenVersion: input.tokenVersion,

  deviceInfo: input.deviceInfo,

  issuedAt: input.issuedAt,
  expiresAt: input.expiresAt,

  revokedAt: null,
  revokeReason: null,

  createdAt: new Date(),
});

    await session.save({session:tx});
    return session._id.toString();
    },{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'}});
  }
}