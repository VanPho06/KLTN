export interface RefreshSessionSnapshot {
  sessionId: string;
  accountId: string;
  accountType: 'PATIENT' | 'STAFF';
  tokenVersion: number;
  expiresAt: Date;
}

export interface RotateRefreshSessionInput {
    //Thông tin cần kiểm tra để đảm bảo phiên hiện tại vẫn còn hợp lệ, chưa bị thay thế.
  sessionId: string;
  accountId: string;
  accountType: 'PATIENT' | 'STAFF';
  expectedTokenVersion: number;
  expectedTokenHash: string;
//Thông tin cần ghi vào DB để thay thế phiên hiện tại bằng phiên mới.
  nextTokenHash: string;
}

// Port riêng để không thay hợp đồng create() đang dùng khi đăng nhập.
export interface RefreshSessionRotationRepository {
  findActiveByTokenHash(hash: string): Promise<RefreshSessionSnapshot | null>;
  rotateIfActive(input: RotateRefreshSessionInput): Promise<boolean>;
}
