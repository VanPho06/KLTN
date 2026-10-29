import type { StaffActivationCodeVerifier, StaffActivationLimits } from './staff-activation.port.js';

export interface RequestStaffActivationInput { phone: string; }
export interface StaffActivationReceipt { challengeId: string; expiresAt: Date; }

export interface PrepareStaffActivationInput extends StaffActivationReceipt {
  phone: string;
  codeHash: string;
  maxAttempts: number;
  requestId: string;
}

export interface StaffActivationRequestRepository {
  /** Tự tìm STAFF/PENDING và staff ACTIVE; thay mã cũ trong một transaction. */
  prepare(input: PrepareStaffActivationInput): Promise<boolean>;
  /** Chỉ PENDING, còn hạn, chưa dùng/chưa hủy mới được chuyển sang SENT. */
  markDelivered(challengeId: string): Promise<boolean>;
  markFailed(challengeId: string): Promise<void>;
}

export interface StaffActivationCodeHasher extends StaffActivationCodeVerifier {
  hash(code: string, challengeId: string): string;
}
export interface StaffActivationCrypto extends StaffActivationCodeHasher {
  generate(): { challengeId: string; code: string };
}

export interface StaffActivationSender {
  /** Resolve khi nhà cung cấp CHẤP NHẬN; không đồng nghĩa SMS đã đến điện thoại. */
  send(input: { phone: string; code: string; challengeId: string }): Promise<void>;
}

export interface StaffActivationRequestLimits {
  consumeRequest(input: { ip: string; phone: string }): Promise<void>;
}
export interface StaffActivationAllLimits extends StaffActivationLimits, StaffActivationRequestLimits {
  /** Hạn mức IP chung, chạy trước JSON parser; khác bucket của từng nghiệp vụ. */
  consumeIngress(ip: string): Promise<void>;
}
