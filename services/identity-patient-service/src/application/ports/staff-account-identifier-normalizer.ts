/**
 * Adapter phải dùng CÙNG quy tắc với đăng ký/đăng nhập hiện có.
 * Trả null khi giá trị không hợp lệ; lỗi vận hành/lập trình phải được throw.
 * Chỉ chuẩn hóa/kiểm tra định dạng, không xác minh quyền sở hữu phone/email.
 */
export interface StaffAccountIdentifierNormalizer {
  normalizePhone(value: string): string | null;
  normalizeEmail(value: string): string | null;
}
