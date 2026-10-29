export type StaffAccountConflictField = 'phone' | 'email' | 'staffCode';

const messages: Record<StaffAccountConflictField, string> = {
  phone: 'Số điện thoại đã được sử dụng cho một tài khoản',
  email: 'Email đã được sử dụng cho một tài khoản',
  staffCode: 'Mã nhân viên đã tồn tại trong cơ sở',
};

// Repository sẽ chuyển lỗi duplicate key đã nhận diện đúng sang lỗi này.
export class StaffAccountConflictError extends Error {
  readonly code = 'STAFF_ACCOUNT_CONFLICT';

  constructor(public readonly field: StaffAccountConflictField) {
    super(messages[field]);
    this.name = 'StaffAccountConflictError';
  }
}
