import type { ErrorRequestHandler } from 'express';
import { StaffActivationError } from '../../../application/errors/staff-activation.error.js';
import { StaffActivationRequestError } from '../../../application/errors/staff-activation-request.error.js';

function parserErrorType(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('type' in error)) return undefined;
  return typeof error.type === 'string' ? error.type : undefined;
}

export const staffActivationErrorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) { next(error); return; }
  if (error instanceof StaffActivationError) {
    res.status(400).json({ error: { code: error.code, message: error.message,
      ...(error.field ? { field: error.field } : {}),
    } });
    return;
  }
  if (error instanceof StaffActivationRequestError) {
    const status = error.code === 'STAFF_ACTIVATION_RATE_LIMITED' ? 429
      : error.code === 'INVALID_STAFF_ACTIVATION_PHONE' ? 400
      : error.code === 'STAFF_ACTIVATION_REQUEST_REPLACED' ? 409 : 503;
    if (status === 429) res.set('Retry-After', String(error.retryAfterSeconds ?? 60));
    res.status(status).json({ error: { code: error.code, message: error.message } });
    return;
  }
  const type = parserErrorType(error);
  if (type === 'entity.too.large') {
    res.status(413).json({ error: { code: 'BODY_TOO_LARGE', message: 'Body vượt giới hạn 8 KB' } });
    return;
  }
  if (type === 'encoding.unsupported' || type === 'charset.unsupported') {
    res.status(415).json({ error: { code: 'UNSUPPORTED_ENCODING', message: 'Không hỗ trợ kiểu mã hóa hoặc nén body này' } });
    return;
  }
  if (type === 'entity.parse.failed' || type === 'request.size.invalid' || type === 'request.aborted') {
    res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Body JSON không hợp lệ hoặc chưa được gửi đầy đủ' } });
    return;
  }
  // Không log toàn bộ error/body vì có thể chứa OTP, mật khẩu hoặc response SMS.
  console.error('STAFF_ACTIVATION_FAILED', {
    requestId: res.getHeader('X-Request-Id'), errorName: error instanceof Error ? error.name : 'UnknownError',
  });
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Không thể xử lý kích hoạt lúc này' } });
};
