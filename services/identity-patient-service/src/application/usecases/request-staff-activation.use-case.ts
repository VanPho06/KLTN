
import { StaffActivationRequestError } from '../errors/staff-activation-request.error.js';
import type {
  RequestStaffActivationInput, StaffActivationReceipt, StaffActivationCrypto,
  StaffActivationRequestRepository, StaffActivationRequestLimits, StaffActivationSender,
} from '../ports/request-staff-activation.port.js';
export interface StaffActivationContext {
    ip: string;
    requestId: string;
}
export class RequestStaffActivationUseCase {
  constructor(
    private readonly repository: StaffActivationRequestRepository,
    private readonly crypto: StaffActivationCrypto,
    private readonly sender: StaffActivationSender,
    private readonly limits: StaffActivationRequestLimits,
  ) {}

  async execute(input: RequestStaffActivationInput, context: StaffActivationContext): Promise<StaffActivationReceipt> {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).some(key => key !== 'phone') ||
        typeof input.phone !== 'string' || !/^0\d{9}$/.test(input.phone.trim())) {
      throw new StaffActivationRequestError(
        'INVALID_STAFF_ACTIVATION_PHONE', 'Số điện thoại cần gồm 10 chữ số và bắt đầu bằng 0',
      );
    }
    
    if (!context || typeof context.ip !== 'string' || !context.ip.trim() ||
        typeof context.requestId !== 'string' || !context.requestId.trim() || context.requestId.length > 128) {
      throw new Error('Thiếu context do controller tạo cho yêu cầu OTP nhân viên');
    }
    // Cùng quy tắc với tài khoản hiện có; chưa tự chuyển +84 sang 0.
    const phone = input.phone.trim();
    await this.limits.consumeRequest({ ip: context.ip, phone });
    const { challengeId, code } = this.crypto.generate();
    // OTP is never written to logs.
    const receipt = { challengeId, expiresAt: new Date(Date.now() + 30 * 60_000) };
    const prepared = await this.repository.prepare({
      ...receipt, phone, codeHash: this.crypto.hash(code, challengeId),
      maxAttempts: 5, requestId: context.requestId,
    });

    // Cùng response cho số chưa có, PATIENT hoặc STAFF không còn PENDING.
    // challengeId ở nhánh này không được lưu và không thể dùng để kích hoạt.
    if (!prepared) return receipt;

    // SMS nằm NGOÀI transaction: callback MongoDB có thể được chạy lại.
    try {
      await this.sender.send({ phone, code, challengeId });
      
    } catch {
      try { await this.repository.markFailed(challengeId); }
      catch {
        throw new StaffActivationRequestError(
          'STAFF_ACTIVATION_UNAVAILABLE', 'Tạm thời không thể xử lý kích hoạt. Vui lòng thử lại sau',
        );
      }
      throw new StaffActivationRequestError(
        'STAFF_ACTIVATION_DELIVERY_UNAVAILABLE', 'Chưa thể gửi mã kích hoạt. Vui lòng thử lại sau',
      );
    }

    if (!await this.repository.markDelivered(challengeId)) {
      throw new StaffActivationRequestError(
        'STAFF_ACTIVATION_REQUEST_REPLACED',
        'Yêu cầu này đã hết hiệu lực. Hãy sử dụng mã của yêu cầu mới nhất hoặc yêu cầu mã mới',
      );
    }
    return receipt;
  }
}
