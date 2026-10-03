import mongoose from 'mongoose';

import {
  RateLimiterMongo,
  RateLimiterRes,
} from 'rate-limiter-flexible';

import type {
  PhoneVerificationRequestLimiter,
} from '../../application/ports/phone-verification-request-limiter.js';

import {
  PhoneVerificationRateLimitError,
  PhoneVerificationUnavailableError,
} from '../../application/errors/phone-verification.errors.js';

export async function createPhoneVerificationRequestLimiter():
  Promise<PhoneVerificationRequestLimiter> {
  const connection = mongoose.connection;
  const db = connection.db;
  
// 0 = disconnected
// 1 = connected
// 2 = connecting
// 3 = disconnecting
  if (connection.readyState !== 1 || !db) {
    throw new Error(
      'Phải kết nối MongoDB trước khi tạo OTP limiter',
    );
  }

  function createLimiter(
    keyPrefix: string,
    points: number,
    duration: number,
  ): RateLimiterMongo {
    return new RateLimiterMongo({
      storeClient: connection.getClient(),
      dbName: db!.databaseName,

      tableName: 'otp_request_limits',
      keyPrefix,

      points,
      duration,

      disableIndexesCreation: true,
    });
  }

  const ipLimiter = createLimiter('otp_ip', 10, 60);
  const phoneCooldown = createLimiter('otp_phone_minute', 1, 60);
  const phoneHourly = createLimiter('otp_phone_hour', 5, 3600);

  for (const limiter of [
    ipLimiter,
    phoneCooldown,
    phoneHourly,
  ]) {
    await limiter.createIndexes();
  }

  async function consume(
    limiter: RateLimiterMongo,
    key: string,
  ): Promise<void> {
    try {
      await limiter.consume(key);
    } catch (error: unknown) {
      if (error instanceof RateLimiterRes) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil(error.msBeforeNext / 1000),
        );

        throw new PhoneVerificationRateLimitError(
          retryAfterSeconds,
        );
      }

      throw new PhoneVerificationUnavailableError(error);
    }
  }

  return {
    async consumeIp(ip: string): Promise<void> {
      await consume(ipLimiter, ip);
    },

    async consumePhone(phone: string): Promise<void> {
      await consume(phoneCooldown, phone);
      await consume(phoneHourly, phone);
    },
  };
}