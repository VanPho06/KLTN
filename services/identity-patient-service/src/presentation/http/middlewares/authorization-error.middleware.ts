import type { ErrorRequestHandler } from 'express';
import { PermissionDeniedError } from '../../../application/errors/permission-denied.error.js';
import { AccessAuthenticationError } from '../../../application/errors/access-authentication.error.js';

export const authorizationErrorHandler: ErrorRequestHandler = (
  error: unknown,
  _req,
  res,
  next,
) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof PermissionDeniedError) {
     console.error('[IAM_FORBIDDEN]', error.stack);

    res.set('Cache-Control', 'no-store');
    res.status(403).json({
      error: { code: error.code, message: error.message },
    });
    return;
  }

  // Fail closed nếu middleware phân quyền không có context xác thực.
  if (error instanceof AccessAuthenticationError) {
    res.set('Cache-Control', 'no-store');
    res.set('WWW-Authenticate', error.code === 'AUTHENTICATION_REQUIRED'
      ? 'Bearer realm="shms"'
      : 'Bearer realm="shms", error="invalid_token"');
    res.status(401).json({
      error: { code: error.code, message: error.message },
    });
    return;
  }

  // Lỗi DB/lập trình vẫn chuyển đến error handler hiện có; không biến thành 403.
  next(error);
};
