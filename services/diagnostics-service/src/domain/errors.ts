/** Domain/application errors are independent of Express and MongoDB. */
export class DiagnosticError extends Error {
  constructor(readonly code: string, message: string, readonly status = 409) {
    super(message);
    this.name = 'DiagnosticError';
  }
}
export function fail(code: string, message: string, status = 409): never {
  throw new DiagnosticError(code, message, status);
}
