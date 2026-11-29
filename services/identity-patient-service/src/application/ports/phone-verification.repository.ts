export interface PhoneVerificationAttempt {
  challengeId: string;

  accountId: string;

  expectedAccountTokenVersion: number;
  
  phone: string;

  expectedCodeHash: string;
}

export interface PhoneVerificationRepository {
  recordFailedAttempt(
    attempt: PhoneVerificationAttempt,
  ): Promise<void>;

  consumeAndActivateAccount(
    attempt: PhoneVerificationAttempt,
  ): Promise<boolean>;
}