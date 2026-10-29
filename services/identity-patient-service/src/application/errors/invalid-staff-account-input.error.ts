import type { CreateStaffAccountInput } from '../ports/create-staff-account.input.js';

export class InvalidStaffAccountInputError extends Error {
  readonly code = 'INVALID_STAFF_ACCOUNT_INPUT';

  constructor(
    public readonly field: keyof CreateStaffAccountInput | 'body',
    message: string,
  ) {
    super(message);
    this.name = 'InvalidStaffAccountInputError';
  }
}
