export class InvalidRegistrationInputError extends Error {
  constructor(
    public readonly field: 'phone' | 'password',
    message: string,
  ) {
    super(message);

    this.name = 'InvalidRegistrationInputError';
  }
}