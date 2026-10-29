import type { Connection } from 'mongoose';
import { ipKeyGenerator } from 'express-rate-limit';
import { RateLimiterMongo, RateLimiterRes } from 'rate-limiter-flexible';
import { StaffActivationRequestError } from '../../application/errors/staff-activation-request.error.js';
import type { StaffActivationAllLimits } from '../../application/ports/request-staff-activation.port.js';

export async function createMongoStaffActivationLimits(connection: Connection): Promise<StaffActivationAllLimits> {
  const db = connection.db;
  if (connection.readyState !== 1 || !db) throw new Error('Kết nối MongoDB trước khi tạo limiter kích hoạt');
  const create = (keyPrefix: string, points: number, duration: number) => new RateLimiterMongo({
    storeClient: connection.getClient(), dbName: db.databaseName,
    tableName: 'staff_activation_limits', keyPrefix, points, duration, disableIndexesCreation: true,
  });
  const ingress = create('ingress_ip', 60, 60);
  const requestIp = create('request_ip', 10, 60);
  const requestPhoneMinute = create('request_phone_minute', 1, 60);
  const requestPhoneHour = create('request_phone_hour', 5, 3600);
  const verifyIp = create('verify_ip', 30, 60);
  const verifyChallenge = create('verify_challenge', 10, 60);
  // Cùng collection, nên chỉ cần tạo các index dùng chung một lần.
  await ingress.createIndexes();

  async function consume(limiter: RateLimiterMongo, key: string): Promise<void> {
    try { await limiter.consume(key); }
    catch (error: unknown) {
      if (error instanceof RateLimiterRes) {
        throw new StaffActivationRequestError(
          'STAFF_ACTIVATION_RATE_LIMITED', 'Bạn gửi quá nhiều yêu cầu. Vui lòng thử lại sau',
          Math.max(1, Math.ceil(error.msBeforeNext / 1000)),
        );
      }
      // Kho hạn mức lỗi: từ chối xử lý, không tự bỏ qua giới hạn.
      throw new StaffActivationRequestError(
        'STAFF_ACTIVATION_UNAVAILABLE', 'Dịch vụ kích hoạt tạm thời không khả dụng',
      );
    }
  }

  return {
    consumeIngress: ip => consume(ingress, ipKeyGenerator(ip)),
    async consumeRequest({ ip, phone }) {
      await consume(requestIp, ipKeyGenerator(ip));
      await consume(requestPhoneMinute, phone);
      await consume(requestPhoneHour, phone);
    },
    async consumeVerify({ ip, challengeId }) {
      await consume(verifyIp, ipKeyGenerator(ip));
      await consume(verifyChallenge, challengeId);
    },
  };
}
