import { createPrivateKey, randomUUID } from 'node:crypto';
import type { KeyObject } from 'node:crypto';

import { SignJWT } from 'jose';

import type {
  AccessTokenIssuer,
  AccessTokenSubject,
  IssuedAccessToken,
} from '../../application/ports/access-token-issuer.js';

export interface JwtAccessTokenConfig {
  privateKeyPem: string;
  keyId: string;
  issuer: string;
  audience: string;
  expiresInSeconds: number;
}

export class JwtAccessTokenIssuer implements AccessTokenIssuer {
  private readonly privateKey: KeyObject;

  constructor(
    private readonly config: Readonly<JwtAccessTokenConfig>,
  ) {
    if (
      !Number.isSafeInteger(config.expiresInSeconds) ||
      config.expiresInSeconds <= 0
    ) {
      throw new Error('Thời hạn access token không hợp lệ');
    }

    if (
      !config.keyId.trim() ||
      !config.issuer.trim() ||
      !config.audience.trim()
    ) {
      throw new Error('Thiếu cấu hình định danh JWT');
    }

    this.privateKey = createPrivateKey(config.privateKeyPem);

    const keySize =
      this.privateKey.asymmetricKeyDetails?.modulusLength ?? 0;

    if (
      this.privateKey.asymmetricKeyType !== 'rsa' ||
      keySize < 2048
    ) {
      throw new Error('JWT yêu cầu RSA private key từ 2048 bit');
    }
  }

  async issue(
    subject: AccessTokenSubject,
  ): Promise<IssuedAccessToken> {
    const issuedAt = Math.floor(Date.now() / 1000);

    const expiresAt =
      issuedAt + this.config.expiresInSeconds;

    const accessToken = await new SignJWT({
      accountType: subject.accountType,
      tokenVersion: subject.tokenVersion,
      tokenUse: 'access',
    })
      .setProtectedHeader({
        alg: 'RS256',
        typ: 'JWT',
        kid: this.config.keyId,
      })
      .setSubject(subject.accountId)
      .setIssuer(this.config.issuer)
      .setAudience(this.config.audience)
      .setJti(randomUUID())
      .setIssuedAt(issuedAt)
      .setExpirationTime(expiresAt)
      .sign(this.privateKey);

    return {
      accessToken,
      expiresIn: this.config.expiresInSeconds,
    };
  }
}