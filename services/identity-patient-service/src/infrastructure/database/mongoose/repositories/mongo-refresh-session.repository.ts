import { Types } from 'mongoose';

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

    const session = await RefreshSessionModel.create({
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

    return session._id.toString();
  }
}