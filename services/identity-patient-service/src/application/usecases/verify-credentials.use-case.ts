import type { UserAccountRepository, PasswordAttempt, PasswordLoginPolicy, } from
  '../ports/user-account.repository.js';

import type { PasswordVerifier } from
  '../ports/password-verifier.js';

export interface VerifyCredentialsInput {
  identifier: {
    type: 'EMAIL' | 'PHONE';
    value: string;
  };
  password: string;
}

export interface VerifyCredentialsOutput {
  accountId: string;
  accountType: 'PATIENT' | 'STAFF';
  tokenVersion: number;
  mustChangePassword?: boolean;
}

export class InvalidCredentialsError extends Error {
  constructor() {
    super('Thông tin đăng nhập không hợp lệ');
    this.name = 'InvalidCredentialsError';
  }
}

export class VerifyCredentialsUseCase {
  constructor(
    private readonly accounts: UserAccountRepository,
    private readonly passwords: PasswordVerifier,
    private readonly policy: PasswordLoginPolicy,
  ) {
    //Cấu hình policy đăng nhập
    if (
      !Number.isSafeInteger(policy.maxFailedAttempts) ||
      policy.maxFailedAttempts < 1 ||
      !Number.isSafeInteger(policy.lockDurationMs) ||
      policy.lockDurationMs < 1
    ) {
      throw new Error('Cấu hình khóa đăng nhập không hợp lệ');
    }
  }

  //UseCase Thực hiện xác thực tài khoản
  async execute(
    input: VerifyCredentialsInput,
  ): Promise<VerifyCredentialsOutput> {

    const value = input.identifier.value.trim();

    if (value.length === 0 || input.password.length === 0) {
      throw new InvalidCredentialsError();
    }

    const account = input.identifier.type === 'EMAIL'
      ? await this.accounts.findByEmail(value)
      : await this.accounts.findByPhone(value);

    if (!account || !account.canLoginWithPassword()) {
      throw new InvalidCredentialsError();
    }

    const accountType = account.accountType;
    const passwordHash = account.passwordHash;

    // Phiên đăng nhập của người dùng không áp dụng cho tài khoản SYSTEM.
    if (accountType === 'SYSTEM' || !passwordHash) {
      throw new InvalidCredentialsError();
    }

    const attempt: PasswordAttempt = {
      accountId: account.id,
      expectedPasswordHash: passwordHash,
      expectedTokenVersion: account.tokenVersion,
    };

    const matches = await this.passwords.verify(
      input.password,
      passwordHash,
    );

    if (!matches) {
      await this.accounts.recordFailedPasswordAttempt(
        attempt,
        this.policy,
      );

      throw new InvalidCredentialsError();
    }

    const accepted = await this.accounts.recordSuccessfulPasswordAttempt(
      attempt,
    );

    if (!accepted) {
      // Tài khoản có thể vừa bị khóa hoặc đổi thông tin xác thực.
      throw new InvalidCredentialsError();
    }

    return {
      accountId: account.id,
      accountType,
      tokenVersion: account.tokenVersion,
      ...(account.mustChangePassword ? { mustChangePassword: true } : {}),
    };
  }
}