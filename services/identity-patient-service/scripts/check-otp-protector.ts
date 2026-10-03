import 'dotenv/config';

import assert from 'node:assert/strict';

import {
  randomBytes,
  randomUUID,
} from 'node:crypto';

import { HmacOtpProtector } from
  '../src/infrastructure/security/hmac-otp-protector.js';

const secret = process.env.OTP_HASH_SECRET;

if (!secret) {
  throw new Error('Thiếu OTP_HASH_SECRET trong .env');
}

const protector = new HmacOtpProtector(secret);

const challengeId = randomUUID();
const code = '038215';

const codeHash = protector.hash(code, challengeId);

// Đúng mã và đúng yêu cầu xác minh.
assert.equal(
  protector.verify(code, challengeId, codeHash),
  true,
);

// Sai mã.
assert.equal(
  protector.verify('038216', challengeId, codeHash),
  false,
);

// Đúng mã nhưng thuộc yêu cầu xác minh khác.
assert.equal(
  protector.verify(code, randomUUID(), codeHash),
  false,
);

// Sử dụng khóa khác.
const otherProtector = new HmacOtpProtector(
  randomBytes(32).toString('hex'),
);

assert.equal(
  otherProtector.verify(code, challengeId, codeHash),
  false,
);

// Giá trị đã lưu không đúng định dạng.
assert.equal(
  protector.verify(code, challengeId, 'invalid'),
  false,
);

console.log('PASS: Bộ bảo vệ OTP hoạt động đúng.');