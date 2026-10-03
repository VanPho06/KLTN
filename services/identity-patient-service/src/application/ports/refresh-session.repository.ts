export interface RefreshSessionDeviceInfo {
  userAgent?: string;
  deviceName?: string;
}

export interface CreateRefreshSessionInput {
  accountId: string;

  tokenHash: string;
  tokenVersion: number;

  deviceInfo: RefreshSessionDeviceInfo | null;

  issuedAt: Date;
  expiresAt: Date;
}

export interface RefreshSessionRepository {
  create(input: CreateRefreshSessionInput): Promise<string>;
}