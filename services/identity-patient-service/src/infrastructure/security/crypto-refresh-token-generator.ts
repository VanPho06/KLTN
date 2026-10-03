import { createHash, randomBytes } from 'node:crypto';

import type {
  GeneratedRefreshToken,
  RefreshTokenGenerator,
} from '../../application/ports/refresh-token-generator.js';

export class CryptoRefreshTokenGenerator
  implements RefreshTokenGenerator
{
  generate(): GeneratedRefreshToken {
    const rawToken = randomBytes(32).toString('base64url');

    return {
      rawToken,
      tokenHash: this.hash(rawToken),
    };
  }

  hash(rawToken: string): string {
    return createHash('sha256')
      .update(rawToken, 'utf8')
      .digest('hex');
  }
}