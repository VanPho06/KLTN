export type StaffAccountReadErrorCode = 'INVALID_STAFF_QUERY' | 'INVALID_STAFF_ID' | 'STAFF_ACCOUNT_NOT_FOUND';

export class StaffAccountReadError extends Error {
  constructor(
    public readonly code: StaffAccountReadErrorCode,
    message: string,
    public readonly field?: string,
  ) {
    super(message);
    this.name = 'StaffAccountReadError';
  }
}
