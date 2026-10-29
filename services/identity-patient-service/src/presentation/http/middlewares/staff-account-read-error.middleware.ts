import type { ErrorRequestHandler } from 'express';
import { StaffAccountReadError } from '../../../application/errors/staff-account-read.error.js';
import { PermissionDeniedError } from '../../../application/errors/permission-denied.error.js';
import { AccessAuthenticationError } from '../../../application/errors/access-authentication.error.js';

export const staffAccountReadErrorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) { next(error); return; }
  if (error instanceof PermissionDeniedError || error instanceof AccessAuthenticationError) {
    // authorizationErrorHandler hiện có sẽ xử lý 403/401 và WWW-Authenticate.
    next(error);
    return;
  }
  if (error instanceof StaffAccountReadError) {
    res.status(error.code === 'STAFF_ACCOUNT_NOT_FOUND' ? 404 : 400).json({ error: {
      code: error.code, message: error.message,
      ...(error.field ? { field: error.field } : {}),
    } });
    return;
  }
  // Log metadata chẩn đoán; không log body, token, thông tin hồ sơ hoặc query tìm kiếm.
  console.error('STAFF_ACCOUNT_READ_FAILED', {
    requestId: res.getHeader('X-Request-Id'), errorName: error instanceof Error ? error.name : 'UnknownError',
  });
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể đọc tài khoản nhân viên lúc này' } });
};
