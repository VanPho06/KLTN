/**
 * Quy tắc tương thích với OTP cũ: trim và 0 + 9 chữ số.
 * Không chuyển +84 thành 0, không xác minh số có thực hoặc thuộc về ai.
 */
export function normalizePhone(value: string): string | null {
  const phone = value.trim();
  return /^0\d{9}$/.test(phone) ? phone : null;
}

/**
 * Giữ cách tra cứu email hiện có: trim, phân biệt hoa/thường.
 * Chỉ hỗ trợ email dạng thông dụng; đây không phải parser toàn bộ RFC email.
 * Muốn đổi sang lowercase phải thống nhất mọi entrypoint và dữ liệu cũ trước.
 */
export function normalizeEmail(value: string): string | null {
  const email = value.trim();
  if (email.length > 254 || /[\s\u0000-\u001f\u007f]/u.test(email)) return null;
  const parts = email.split('@');
  if (parts.length !== 2) return null;
  const local = parts[0], domain = parts[1];
  if (!local || !domain || local.length > 64 || local.startsWith('.') ||
      local.endsWith('.') || local.includes('..') || !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) {
    return null;
  }
  const labels = domain.split('.');
  if (labels.length < 2 || !labels.every(label =>
    label.length <= 63 && /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label))) {
    return null;
  }
  return email;
}
