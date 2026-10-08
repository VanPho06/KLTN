import { createPublicKey } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { errors, jwtVerify } from 'jose';

import { AccessAuthenticationError } from '../../application/errors/access-authentication.error.js';
import type {
  AccessTokenVerifier,
  VerifiedAccessToken,
} from '../../application/ports/access-token-verifier.js';

export interface JoseAccessTokenVerifierConfig {
  publicKeyPem: string;
  keyId: string;
  issuer: string;
  audience: string;
}

export class JoseAccessTokenVerifier implements AccessTokenVerifier {
  private readonly publicKey: KeyObject;

  constructor(private readonly config: Readonly<JoseAccessTokenVerifierConfig>) {
    if (!config.keyId.trim() || !config.issuer.trim() || !config.audience.trim()) {
      throw new Error('Thiếu cấu hình xác minh JWT');
    }

    this.publicKey = createPublicKey(config.publicKeyPem);

    if (
      this.publicKey.asymmetricKeyType !== 'rsa' ||
      (this.publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
    ) {
      throw new Error('JWT yêu cầu RSA public key từ 2048 bit');
    }
  }

  async verify(rawToken: string): Promise<VerifiedAccessToken> {
    try {
      const { payload, protectedHeader } = await jwtVerify(rawToken, this.publicKey, {
        algorithms: ['RS256'],
        issuer: this.config.issuer,
        audience: this.config.audience,
        typ: 'JWT',
        requiredClaims: [
          'sub', 'iat', 'exp', 'jti', 'accountType', 'tokenVersion', 'tokenUse',
        ],
        clockTolerance: 5,
      });

      const now = Math.floor(Date.now() / 1000);

      if (
        protectedHeader.kid !== this.config.keyId ||
        payload.tokenUse !== 'access' ||
        typeof payload.sub !== 'string' ||
        !/^[a-f0-9]{24}$/.test(payload.sub) ||
        (payload.accountType !== 'PATIENT' && payload.accountType !== 'STAFF') ||
        typeof payload.tokenVersion !== 'number' ||
        !Number.isSafeInteger(payload.tokenVersion) ||
        payload.tokenVersion < 0 ||
        typeof payload.jti !== 'string' ||
        !payload.jti.trim() ||
        typeof payload.iat !== 'number' ||
        !Number.isSafeInteger(payload.iat) ||
        payload.iat > now + 5 ||
        typeof payload.exp !== 'number' ||
        !Number.isSafeInteger(payload.exp) ||
        payload.exp <= payload.iat
      ) {
        throw new AccessAuthenticationError('INVALID_ACCESS_TOKEN');
      }

      return {
        accountId: payload.sub,
        accountType: payload.accountType,
        tokenVersion: payload.tokenVersion,
      };
    } catch (error: unknown) {
      if (error instanceof errors.JWTExpired) {
        throw new AccessAuthenticationError('ACCESS_TOKEN_EXPIRED');
      }
      if (error instanceof errors.JOSEError) {
        throw new AccessAuthenticationError('INVALID_ACCESS_TOKEN');
      }
      // Lỗi hệ thống không bị biến thành lỗi thông tin đăng nhập.
      throw error;
    }
  }
}
