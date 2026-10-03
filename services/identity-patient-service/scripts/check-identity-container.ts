import assert from 'node:assert/strict';
import { createPublicKey } from 'node:crypto';

import { jwtVerify } from 'jose';

import {
  loadIdentityAuthConfig,
} from '../src/main/auth-config.js';

import {
  createIdentityContainer,
} from '../src/main/container.js';

import {
  JwtAccessTokenIssuer,
} from '../src/infrastructure/security/jwt-access-token-issuer.js';

const config = loadIdentityAuthConfig();

// Kiểm tra có thể khởi tạo các dependency thật.
createIdentityContainer(config);

// Kiểm tra cặp khóa đang lưu trên máy.
const issuer = new JwtAccessTokenIssuer(config.jwt);

const result = await issuer.issue({
  accountId: 'configuration-check',
  accountType: 'STAFF',
  tokenVersion: 0,
});

const { payload, protectedHeader } = await jwtVerify(
  result.accessToken,
  createPublicKey(config.publicKeyPem),
  {
    algorithms: ['RS256'],
    issuer: config.jwt.issuer,
    audience: config.jwt.audience,
    typ: 'JWT',
    requiredClaims: ['sub', 'iat', 'exp', 'jti'],
  },
);

assert.equal(payload.sub, 'configuration-check');
assert.equal(protectedHeader.kid, config.jwt.keyId);

console.log(
  'OK: cấu hình hợp lệ, cặp khóa xác minh được token và container khởi tạo thành công.',
);