import 'dotenv/config';

import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import { RequestPhoneVerificationUseCase } from
  '../src/application/usecases/request-phone-verification.use-case.js';

import { MongoUserAccountRepository } from
  '../src/infrastructure/database/mongoose/repositories/mongo-user-account.repository.js';

import { MongoOtpChallengeRepository } from
  '../src/infrastructure/database/mongoose/repositories/mongo-otp-challenge.repository.js';

import { OtpChallengeModel } from
  '../src/infrastructure/database/mongoose/models/otp-challenges.model.js';

import { CryptoOtpGenerator } from
  '../src/infrastructure/security/crypto-otp-generator.js';

import { HmacOtpProtector } from
  '../src/infrastructure/security/hmac-otp-protector.js';

import { InMemoryPhoneVerificationSender } from
  './support/in-memory-phone-verification-sender.js';

async function main(): Promise<void> {
  // Nhận số điện thoại từ lệnh chạy script.
  const phone = process.argv[2]?.trim();

  if (!phone) {
    throw new Error(
      'Hãy truyền số điện thoại của tài khoản thử nghiệm vào cuối lệnh',
    );
  }

  const mongoUri = process.env.MONGODB_URI;
  const otpSecret = process.env.OTP_HASH_SECRET;

  if (!mongoUri) {
    throw new Error('Thiếu MONGODB_URI trong .env');
  }

  if (!otpSecret) {
    throw new Error('Thiếu OTP_HASH_SECRET trong .env');
  }

  // Khởi tạo các thành phần mà usecase cần.
  const accounts = new MongoUserAccountRepository();
  const challenges = new MongoOtpChallengeRepository();
  const generator = new CryptoOtpGenerator();
  const protector = new HmacOtpProtector(otpSecret);
  const sender = new InMemoryPhoneVerificationSender();

  const useCase = new RequestPhoneVerificationUseCase(
    accounts,
    challenges,
    generator,
    protector,
    sender,
  );

  try {
    await mongoose.connect(mongoUri);
    await OtpChallengeModel.init();

    // Gọi usecase thật.
    const result = await useCase.execute({ phone });

    // Lấy tin nhắn mà bộ gửi giả lập đã nhận.
    const message = sender.getByChallengeId(
      result.challengeId,
    );

    assert.ok(
      message,
      'Usecase phải gọi bộ phận gửi mã',
    );

    // Đọc lại yêu cầu từ MongoDB.
    const challenge = await challenges.findById(
      result.challengeId,
    );

    assert.ok(
      challenge,
      'Yêu cầu OTP phải được lưu trong MongoDB',
    );

    assert.equal(challenge.targetNormalized, phone);
    assert.equal(challenge.usedAt, null);

    // OTP đúng phải khớp HMAC đã lưu.
    assert.equal(
      protector.verify(
        message.code,
        challenge.challengeId,
        challenge.codeHash,
      ),
      true,
      'OTP đúng phải khớp HMAC trong database',
    );

    // Chọn một mã chắc chắn khác mã vừa sinh.
    const wrongCode =
      message.code === '000000' ? '000001' : '000000';

    assert.equal(
      protector.verify(
        wrongCode,
        challenge.challengeId,
        challenge.codeHash,
      ),
      false,
      'OTP sai phải bị từ chối khi đối chiếu HMAC',
    );

    // Kết quả usecase chỉ được chứa hai trường này.
    assert.deepEqual(
      Object.keys(result).sort(),
      ['challengeId', 'expiresAt'],
    );

    // Truy vấn thông thường phải ẩn codeHash.
    const recordWithoutHash = await OtpChallengeModel
      .findById(result.challengeId)
      .lean()
      .exec();

    assert.ok(recordWithoutHash);

    assert.equal(
      Object.hasOwn(recordWithoutHash, 'codeHash'),
      false,
    );

    assert.equal(
      Object.hasOwn(recordWithoutHash, 'code'),
      false,
    );

    // Yêu cầu cấp OTP không được tự kích hoạt tài khoản.
    const account = await accounts.findByPhone(phone);

    assert.ok(
      account?.canRequestPhoneVerification(),
      'Tài khoản phải vẫn là PATIENT/PENDING',
    );

    console.log(
      'PASS: OTP đã được tạo, lưu và đối chiếu HMAC đúng.',
    );

    console.log(
      'PASS: Kết quả không chứa OTP; tài khoản vẫn PENDING.',
    );

    console.log('Challenge ID:', result.challengeId);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(
    'FAIL:',
    error instanceof Error
      ? error.message
      : 'Lỗi không xác định',
  );

  process.exitCode = 1;
});