export type OtpTargetType = 'EMAIL' | 'PHONE';
export type OtpPurpose = 'VERIFY_ACCOUNT' | 'RESET_PASSWORD' | 'LOGIN_CHALLENGE' |'ACTIVATE_STAFF';
export type OtpDeliveryStatus =
    | 'PENDING'
    | 'SENT'
    | 'FAILED';
export interface CreateOtpChallengeInput {
    challengeId: string;
    accountId: string;
    accountTokenVersion: number;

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
    accountTokenVersion: number;

    targetType: OtpTargetType;
    targetNormalized: string;
    purpose: OtpPurpose;

    codeHash: string;

    attempts: number;
    maxAttempts: number;

    expiresAt: Date;
    usedAt: Date | null;
    createdAt: Date;
    deliveryStatus: OtpDeliveryStatus;
}
export interface OtpChallengeRepository {
    generateId(): string;
    create(input: CreateOtpChallengeInput): Promise<void>;

    findById(challengeId: string): Promise<OtpChallengeData | null>;
    invalidateUnusedByAccountId(accountId:string): Promise<boolean>

    markDeliverySent(challengeId: string): Promise<boolean>;
    markDeliveryFailed(challengeId: string): Promise<boolean>;
}