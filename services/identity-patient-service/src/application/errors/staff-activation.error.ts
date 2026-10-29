export type StaffActivationErrorCode =
  | 'INVALID_STAFF_ACTIVATION_INPUT'
  | 'STAFF_ACTIVATION_INVALID_OR_EXPIRED'
  | 'STAFF_ACTIVATION_WRONG_CODE'
  | 'STAFF_ACTIVATION_ATTEMPTS_EXHAUSTED';

export class StaffActivationError extends Error {
  constructor(
    public readonly code: StaffActivationErrorCode,
    message: string,
    public readonly field?: 'body' | 'challengeId' | 'code' | 'newPassword',
  ) {
    super(message);
    this.name = 'StaffActivationError';
  }
}
