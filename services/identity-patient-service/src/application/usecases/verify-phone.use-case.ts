import type {
  OtpChallengeRepository,
} from '../ports/otp-challenge.repository.js';

import type {
  OtpProtector,
} from '../ports/otp-protector.js';

import type {
  PhoneVerificationAttempt,
  PhoneVerificationRepository,
} from '../ports/phone-verification.repository.js';

import {
  InvalidPhoneVerificationCodeError,
} from '../errors/phone-verification.errors.js';

export interface VerifyPhoneInput {
  challengeId: string;
  code: string;
}

export interface VerifyPhoneOutput {
  accountId: string;
  status: 'ACTIVE';
}

export class VerifyPhoneUseCase {
  constructor(
    private readonly challenges: OtpChallengeRepository,

    private readonly protector: OtpProtector,

    private readonly verifications:
      PhoneVerificationRepository,
  ) {}

  async execute(
    input: VerifyPhoneInput,
  ): Promise<VerifyPhoneOutput> {
    if (
      typeof input.challengeId !== 'string' ||
      typeof input.code !== 'string'
    ) {
      throw new InvalidPhoneVerificationCodeError();
    }

    const challengeId = input.challengeId.trim();
    const code = input.code;

    if (
      challengeId.length !== 24 ||
      !/^[a-f0-9]{24}$/i.test(challengeId) ||
      code.length !== 6 ||
      !/^[0-9]{6}$/.test(code)
    ) {
      throw new InvalidPhoneVerificationCodeError();
    }

    const challenge = await this.challenges.findById(
      challengeId,
    );

    if (
      !challenge ||
      !challenge.accountId ||
      !Number.isSafeInteger(challenge.accountTokenVersion) ||
      challenge.accountTokenVersion < 0 ||
      challenge.targetType !== 'PHONE' ||
      challenge.purpose !== 'VERIFY_ACCOUNT' ||
      challenge.usedAt !== null ||
      challenge.attempts >= challenge.maxAttempts ||
      challenge.expiresAt.getTime() <= Date.now()
    ) {
      throw new InvalidPhoneVerificationCodeError();
    }

    const attempt: PhoneVerificationAttempt = {
      challengeId: challenge.challengeId,
      accountId: challenge.accountId,
       expectedAccountTokenVersion: challenge.accountTokenVersion,
      phone: challenge.targetNormalized,
      expectedCodeHash: challenge.codeHash,
    };

    const matches = this.protector.verify(
      code,
      challenge.challengeId,
      challenge.codeHash,
    );

    if (!matches) {
      await this.verifications.recordFailedAttempt(
        attempt,
      );

      throw new InvalidPhoneVerificationCodeError();
    }

    const activated =
      await this.verifications.consumeAndActivateAccount(
        attempt,
      );

    if (!activated) {
      throw new InvalidPhoneVerificationCodeError();
    }

    return {
      accountId: challenge.accountId,
      status: 'ACTIVE',
    };
  }
}