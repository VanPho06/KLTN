export class PhoneAlreadyRegisteredError extends Error {
  constructor() {
    super('Số điện thoại đã được đăng ký');

    this.name = 'PhoneAlreadyRegisteredError';
  }
}