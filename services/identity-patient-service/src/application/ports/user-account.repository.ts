import type { UserAccount } from "../../domain/entities/user-account.entity.js";



export interface PasswordLoginPolicy {
  maxFailedAttempts: number;
  lockDurationMs: number;
}
export interface PasswordAttempt {
  accountId: string;
  expectedPasswordHash: string;
  expectedTokenVersion: number;
}
export interface CreatePatientAccountInput {
  phone: string;
  passwordHash: string;
}

export interface CreatePatientAccount {
  accountId: string;
  accountType: 'PATIENT';
  status: 'PENDING';
  tokenVersion: number;
}
export interface UserAccountRepository {
    findByEmail(email:string): Promise<UserAccount | null>;
    findByPhone(phone:string): Promise<UserAccount | null>;
    recordFailedPasswordAttempt(attempt: PasswordAttempt,policy: PasswordLoginPolicy,): Promise<boolean>;
    recordSuccessfulPasswordAttempt(attempt: PasswordAttempt): Promise<boolean>;
    createPendingPatientAccount(input: CreatePatientAccountInput): Promise<CreatePatientAccount>;
}

