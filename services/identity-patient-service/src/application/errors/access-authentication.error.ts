export type AccessAuthenticationErrorCode =
  | 'AUTHENTICATION_REQUIRED'
  | 'INVALID_ACCESS_TOKEN'
  | 'ACCESS_TOKEN_EXPIRED';

const messages: Record<AccessAuthenticationErrorCode, string> = {
  AUTHENTICATION_REQUIRED: 'Vui lòng đăng nhập để tiếp tục.',
  INVALID_ACCESS_TOKEN: 'Thông tin xác thực không còn hợp lệ. Vui lòng đăng nhập lại.',
  ACCESS_TOKEN_EXPIRED: 'Access token đã hết hạn.',
};

export class AccessAuthenticationError extends Error {
  constructor(public readonly code: AccessAuthenticationErrorCode) {
    super(messages[code]);
    this.name = 'AccessAuthenticationError';
  }
}
