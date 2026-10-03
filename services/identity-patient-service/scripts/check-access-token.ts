import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';

import { errors, jwtVerify } from 'jose';

import { JwtAccessTokenIssuer } from
  '../src/infrastructure/security/jwt-access-token-issuer.js';

// Khóa này chỉ phục vụ kiểm tra.
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});

const tokenIssuer = new JwtAccessTokenIssuer({
  privateKeyPem: privateKey
    .export({
      type: 'pkcs8',
      format: 'pem',
    })
    .toString(),

  keyId: 'test-key-1',
  issuer: 'shms-identity',
  audience: 'shms-api',
  expiresInSeconds: 900,
});

// Dữ liệu giả lập cho bài kiểm tra.
const result = await tokenIssuer.issue({
  accountId: 'test-account-01',
  accountType: 'STAFF',
  tokenVersion: 0,
});

const verifyOptions = {
  algorithms: ['RS256'],
  issuer: 'shms-identity',
  audience: 'shms-api',
  typ: 'JWT',
  requiredClaims: ['sub', 'iat', 'exp', 'jti'],
};

// 1. Token hợp lệ phải xác minh được.
const { payload } = await jwtVerify(
  result.accessToken,
  publicKey,
  verifyOptions,
);

assert.equal(payload.sub, 'test-account-01');
assert.equal(payload.accountType, 'STAFF');
assert.equal(payload.tokenVersion, 0);
assert.equal(payload.tokenUse, 'access');
assert.equal(result.expiresIn, 900);
assert.equal(payload.exp, Number(payload.iat) + 900);

// 2. Token dành cho audience khác phải bị từ chối.
await assert.rejects(
  () =>
    jwtVerify(result.accessToken, publicKey, {
      ...verifyOptions,
      audience: 'another-system',
    }),
  errors.JWTClaimValidationFailed,
);

// 3. Giả lập thời điểm sau khi token hết hạn.
await assert.rejects(
  () =>
    jwtVerify(result.accessToken, publicKey, {
      ...verifyOptions,
      currentDate: new Date(Date.now() + 901_000),
    }),
  errors.JWTExpired,
);

console.log(
  'OK: token hợp lệ được chấp nhận; sai audience và hết hạn bị từ chối.',
);