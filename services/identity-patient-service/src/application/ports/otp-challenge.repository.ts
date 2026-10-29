export type OtpTargetType = 'EMAIL' | 'PHONE';
export type OtpPurpose = 'VERIFY_ACCOUNT' | 'RESET_PASSWORD' | 'LOGIN_CHALLENGE' |'ACTIVATE_STAFF';

export interface CreateOtpChallengeInput {
    challengeId: string;
    accountId: string;
    targetType: OtpTargetType;
    targetNormalized: string;
    purpose: OtpPurpose;

    codeHash: string;
    maxAttempts: number;
    expiresAt: Date;

}
export interface OtpChallengeData {
    challengeId: string;
    accountId: string;
    targetType: OtpTargetType;
    targetNormalized: string;
    purpose: OtpPurpose;

    codeHash: string;

    attempts: number;
    maxAttempts: number;

    expiresAt: Date;
    usedAt: Date | null;
    createdAt: Date;
}
export interface OtpChallengeRepository {
    generateId(): string;
    create(input: CreateOtpChallengeInput): Promise<void>;

    findById(challengeId: string): Promise<OtpChallengeData | null>;
    invalidateUnusedByAccountId(accountId:string): Promise<boolean>
}