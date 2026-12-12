import type {
  VerifyCredentialsInput,
  VerifyCredentialsUseCase,
} from './verify-credentials.use-case.js';

import type {
  AccessTokenIssuer,
} from '../ports/access-token-issuer.js';

import type {
  RefreshTokenGenerator,
} from '../ports/refresh-token-generator.js';

import type {
  RefreshSessionDeviceInfo,
  RefreshSessionRepository,
} from '../ports/refresh-session.repository.js';

export class PasswordChangeRequiredError extends Error {
  constructor() { super('Cần đổi mật khẩu tạm thời trước khi đăng nhập'); this.name = 'PasswordChangeRequiredError'; }
}

export interface LoginInput extends VerifyCredentialsInput {
  deviceInfo?: RefreshSessionDeviceInfo | null;
}

export interface LoginOutput {
  account: {
    accountId: string;
    accountType: 'PATIENT' | 'STAFF';
  };

  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;

  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

export interface LoginPolicy {
  refreshTokenTtlSeconds: number;
}

export class LoginUseCase {
  constructor(
    private readonly verifyCredentials: VerifyCredentialsUseCase,
    private readonly accessTokens: AccessTokenIssuer,
    private readonly refreshTokens: RefreshTokenGenerator,
    private readonly sessions: RefreshSessionRepository,
    private readonly policy: Readonly<LoginPolicy>,
  ) {
    if (
      !Number.isSafeInteger(policy.refreshTokenTtlSeconds) ||
      policy.refreshTokenTtlSeconds <= 0
    ) {
      throw new Error('Thời hạn refresh token không hợp lệ');
    }
  }

  async execute(input: LoginInput): Promise<LoginOutput> {
    // 1. Xác minh tài khoản, mật khẩu và điều kiện đăng nhập.
    const account = await this.verifyCredentials.execute({
      identifier: input.identifier,
      password: input.password,
    });

    // Never mint normal access/refresh tokens for temporary credentials.
    if (account.mustChangePassword === true) throw new PasswordChangeRequiredError();

    // 2. Xác định thời hạn của phiên đăng nhập.
    const issuedAt = new Date();

    const refreshTokenExpiresAt = new Date(
      issuedAt.getTime() +
        this.policy.refreshTokenTtlSeconds * 1000,
    );

    if (!Number.isFinite(refreshTokenExpiresAt.getTime())) {
      throw new Error('Thời điểm hết hạn refresh token không hợp lệ');
    }

    // 3. Tạo refresh token và bản băm tương ứng.
    const refreshToken = this.refreshTokens.generate();

    // 4. Tạo access token từ thông tin tài khoản đã xác minh.
    const accessToken = await this.accessTokens.issue({
      accountId: account.accountId,
      accountType: account.accountType,
      tokenVersion: account.tokenVersion,
    });

    // 5. Lưu phiên; chỉ lưu bản băm của refresh token.
    await this.sessions.create({
      accountId: account.accountId,

      tokenHash: refreshToken.tokenHash,
      tokenVersion: account.tokenVersion,

      deviceInfo: input.deviceInfo ?? null,

      issuedAt,
      expiresAt: refreshTokenExpiresAt,
    });

    // 6. Chỉ trả kết quả sau khi lưu phiên thành công.
    return {
      account: {
        accountId: account.accountId,
        accountType: account.accountType,
      },

      accessToken: accessToken.accessToken,
      tokenType: 'Bearer',
      expiresIn: accessToken.expiresIn,

      refreshToken: refreshToken.rawToken,
      refreshTokenExpiresAt,
    };
  }
}