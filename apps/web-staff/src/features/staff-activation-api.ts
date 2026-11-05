import axios from 'axios';

/**
 * S1 staff activation is intentionally PUBLIC. A PENDING staff account has no
 * usable access token. Do not call authenticatedGateway here: its 401 refresh
 * interceptor would try to refresh a session that does not exist.
 */
const publicGateway = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL?.trim() || 'http://localhost:3000',
  timeout: 20_000,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
});

export interface StaffActivationReceipt {
  challengeId: string;
  expiresAt: string;
}

export interface VerifyStaffActivationInput {
  challengeId: string;
  code: string;
  newPassword: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isObjectId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value);

/** POST /auth/staff-activation/request — 202 for eligible and ineligible phone numbers. */
export async function requestStaffActivation(phone: string): Promise<StaffActivationReceipt> {
  const response = await publicGateway.post<unknown>(
    '/auth/staff-activation/request',
    { phone },
  );
  const envelope = response.data;
  const data = isRecord(envelope) ? envelope.data : null;
  if (!isRecord(data) || !isObjectId(data.challengeId) ||
      typeof data.expiresAt !== 'string' ||
      !Number.isFinite(Date.parse(data.expiresAt))) {
    throw new Error('Phản hồi yêu cầu kích hoạt từ S1 không đúng hợp đồng.');
  }
  return { challengeId: data.challengeId.toLowerCase(), expiresAt: data.expiresAt };
}

/** POST /auth/staff-activation/verify — only S1 may decide whether the OTP is valid. */
export async function verifyStaffActivation(input: VerifyStaffActivationInput): Promise<void> {
  const response = await publicGateway.post<unknown>(
    '/auth/staff-activation/verify',
    input,
  );
  const envelope = response.data;
  const data = isRecord(envelope) ? envelope.data : null;
  if (!isRecord(data) || data.accountType !== 'STAFF' ||
      data.status !== 'ACTIVE' || !isObjectId(data.accountId)) {
    throw new Error('Phản hồi kích hoạt từ S1 không đúng hợp đồng.');
  }
}

export function staffActivationErrorMessage(error: unknown): string {
  if (!axios.isAxiosError(error)) {
    return error instanceof Error ? error.message : 'Không thể hoàn tất thao tác.';
  }
  if (!error.response) return 'Không thể kết nối API Gateway. Kiểm tra S1 và kết nối mạng.';
  const body: unknown = error.response.data;
  const apiError = isRecord(body) && isRecord(body.error) ? body.error : null;
  const code = apiError?.code;
  switch (code) {
    case 'STAFF_ACTIVATION_WRONG_CODE':
      return 'Mã OTP không chính xác. Vui lòng kiểm tra và nhập lại.';
    case 'STAFF_ACTIVATION_ATTEMPTS_EXHAUSTED':
      return 'Đã vượt số lần nhập OTP. Hãy yêu cầu mã kích hoạt mới.';
    case 'STAFF_ACTIVATION_INVALID_OR_EXPIRED':
      return 'Mã kích hoạt không hợp lệ, đã hết hạn hoặc đã được sử dụng.';
    case 'STAFF_ACTIVATION_RATE_LIMITED':
      return 'Có quá nhiều yêu cầu. Vui lòng thử lại sau.';
    case 'STAFF_ACTIVATION_REQUEST_REPLACED':
      return 'Yêu cầu OTP vừa được thay thế. Vui lòng yêu cầu mã mới.';
    case 'STAFF_ACTIVATION_DELIVERY_UNAVAILABLE':
      return 'Hiện chưa thể gửi OTP. Vui lòng thử lại sau.';
    case 'ORIGIN_NOT_ALLOWED':
      return 'Web Staff chưa được S1 cho phép truy cập. Kiểm tra AUTH_ALLOWED_ORIGINS.';
    case 'VALIDATION_ERROR':
    case 'INVALID_STAFF_ACTIVATION_PHONE':
    case 'INVALID_STAFF_ACTIVATION_INPUT':
      return 'Dữ liệu không hợp lệ. Vui lòng kiểm tra số điện thoại, OTP và mật khẩu.';
    default:
      break;
  }
  if (error.response.status === 429) return 'Bạn thao tác quá nhiều lần. Vui lòng thử lại sau.';
  if (error.response.status === 404) return 'Chưa tìm thấy endpoint kích hoạt tại API Gateway.';
  if (error.response.status >= 500) return 'Dịch vụ kích hoạt đang gặp sự cố. Vui lòng thử lại.';
  if (typeof apiError?.message === 'string') return apiError.message;
  return 'Yêu cầu kích hoạt không thành công.';
}

/** Parse S1 business error code without exposing OTP or response body. */
export function staffActivationErrorCode(error: unknown): string | null {
  if (!axios.isAxiosError(error)) return null;
  const body: unknown = error.response?.data;
  const apiError = isRecord(body) && isRecord(body.error) ? body.error : null;
  return apiError && typeof apiError.code === 'string' ? apiError.code : null;
}

/** Respect S1 Retry-After when an OTP resend is rate-limited. */
export function staffActivationRetryAfterSeconds(error: unknown): number | null {
  if (!axios.isAxiosError(error)) return null;
  const value: unknown = error.response?.headers?.['retry-after'];
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const number = Number(raw);
  if (Number.isFinite(number) && number >= 1 && number <= 3600) return Math.ceil(number);
  if (typeof raw === 'string') {
    const timestamp = Date.parse(raw);
    if (Number.isFinite(timestamp)) return Math.max(1, Math.min(3600, Math.ceil((timestamp - Date.now()) / 1000)));
  }
  return null;
}
