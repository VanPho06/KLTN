export interface StaffActivationChallenge {
    readonly challengeId: string;
    readonly accountId: string;
    readonly staffId: string;
    readonly facilityId: string;
    readonly phone: string;
    readonly accountTokenVersion: number;
    readonly codeHash: string;
}

export type StaffActivationAttempt = {
    challenge : StaffActivationChallenge;
    requestId: string;
} & (
  | { kind: 'WRONG_CODE' }
  | { kind: 'VERIFIED'; passwordHash: string }
);
export type StaffActivationAttemptResult =
  | { kind: 'ACTIVATED' }
  | { kind: 'INVALID' }
  | { kind: 'WRONG_CODE' }
  | { kind: 'ATTEMPTS_EXHAUSTED' };

  export interface StaffActivationRepository {
  /**
   * Chỉ đọc OTP purpose=ACTIVATE_STAFF đã được gửi, còn hạn/còn lượt,
   * chưa dùng/chưa bị hủy. Snapshot ràng buộc tài khoản STAFF/PENDING,
   * số điện thoại, tokenVersion và hồ sơ staff liên kết hai chiều.
   * Không trả mật khẩu hoặc password hash hiện tại.
   */
  findUsableChallenge(challengeId: string): Promise<StaffActivationChallenge | null>;

  /**
   * Infrastructure PHẢI kiểm tra lại mọi điều kiện bằng dữ liệu hiện tại.
   * Không coi snapshot hoặc kind=VERIFIED là đủ để ghi không điều kiện.
   *
   * WRONG_CODE: tăng attempts có điều kiện và COMMIT trước khi trả kết quả.
   * VERIFIED: trong cùng transaction của S1, kiểm tra/ghi bảo vệ staff
   * ACTIVE, xác nhận account STAFF/PENDING + phone + tokenVersion và
   * challenge đúng mục đích, deliveryStatus=SENT, còn hạn theo giờ DB,
   * chưa dùng/chưa hủy/còn lượt, codeHash và binding khớp snapshot.
   * Sau đó dùng OTP, thay password bằng hash mới, đặt account ACTIVE,
   * verifiedAt, xóa khóa tạm/bộ đếm sai, tăng tokenVersion, vô hiệu hóa
   * OTP kích hoạt còn lại và ghi audit. Thất bại phải rollback toàn bộ.
   *
   * Không gán role, không đổi permissionsCode, không gửi SMS trong transaction.
   */
  applyAttempt(input: StaffActivationAttempt): Promise<StaffActivationAttemptResult>;
}
export interface StaffActivationCodeVerifier {
  verify(code: string, challengeId: string, expectedHash: string): boolean;
}

export interface StaffActivationLimits {
  // Hạn mức chia sẻ giữa các instance; lỗi kho hạn mức phải từ chối xử lý.
  consumeVerify(input: { ip: string; challengeId: string }): Promise<void>;
}