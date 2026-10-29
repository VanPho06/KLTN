export type StaffActivationRequestErrorCode =
  | 'INVALID_STAFF_ACTIVATION_PHONE'
  | 'STAFF_ACTIVATION_RATE_LIMITED'
  | 'STAFF_ACTIVATION_UNAVAILABLE'
  | 'STAFF_ACTIVATION_DELIVERY_UNAVAILABLE'
  | 'STAFF_ACTIVATION_REQUEST_REPLACED';

export class StaffActivationRequestError extends Error {
  constructor(
    public readonly code: StaffActivationRequestErrorCode,
    message: string,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'StaffActivationRequestError';
  }
}
