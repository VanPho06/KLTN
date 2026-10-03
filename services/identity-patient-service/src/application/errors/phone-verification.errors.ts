export class InvalidPhoneVerificationInputError extends Error {
  readonly field = 'phone';

  constructor() {
    super('Số điện thoại không hợp lệ');

    this.name = 'InvalidPhoneVerificationInputError';
  }
}

export class PhoneVerificationNotAllowedError extends Error {
  constructor() {
    super('Không thể yêu cầu xác minh cho tài khoản này');

    this.name = 'PhoneVerificationNotAllowedError';
  }
}

export class PhoneVerificationDeliveryError extends Error {
  constructor(cause: unknown) {
    super(
      'Chưa thể xác nhận việc gửi mã OTP',
      { cause },
    );

    this.name = 'PhoneVerificationDeliveryError';
  }
}
export class PhoneVerificationRateLimitError extends Error {
  constructor(public readonly retryAfterSeconds: number) {
    super('Bạn gửi yêu cầu quá thường xuyên');
    this.name = 'PhoneVerificationRateLimitError';
  }
}

export class PhoneVerificationUnavailableError extends Error {
  constructor(cause: unknown) {
    super('Dịch vụ xác minh tạm thời chưa khả dụng', {
      cause,
    });

    this.name = 'PhoneVerificationUnavailableError';
  }
}
export class InvalidPhoneVerificationCodeError extends Error {
  constructor() {
    super('Mã xác minh không hợp lệ hoặc đã hết hiệu lực');

    this.name = 'InvalidPhoneVerificationCodeError';
  }
}