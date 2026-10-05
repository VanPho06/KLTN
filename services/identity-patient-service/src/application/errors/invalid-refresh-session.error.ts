export class InvalidRefreshSessionError extends Error {
  constructor(message:string) {
    super(message);
    this.name = 'InvalidRefreshSessionError';
  }
}
