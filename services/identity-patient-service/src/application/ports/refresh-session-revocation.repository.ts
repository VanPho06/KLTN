/** Hợp đồng thu hồi một phiên; không phụ thuộc HTTP hoặc MongoDB. */
export interface RefreshSessionRevocationRepository {
  /** Không có phiên phù hợp hoặc phiên đã thu hồi thì không làm gì. */
  revokeByTokenHash(tokenHash: string): Promise<void>;
}
