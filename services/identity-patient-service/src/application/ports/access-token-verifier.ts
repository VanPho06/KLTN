export interface VerifiedAccessToken {
  accountId: string;
  accountType: 'PATIENT' | 'STAFF';
  tokenVersion: number;
}
export interface AccessTokenVerifier {
  // Chỉ trả claims sau khi chữ ký và các ràng buộc JWT đều hợp lệ.
  verify(rawToken: string): Promise<VerifiedAccessToken>;
}
