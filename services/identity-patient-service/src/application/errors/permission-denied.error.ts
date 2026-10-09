export class PermissionDeniedError extends Error {
  readonly code = 'FORBIDDEN';

  constructor() {
    super('Bạn không có quyền thực hiện thao tác này');
    this.name = 'PermissionDeniedError';
  }
}
