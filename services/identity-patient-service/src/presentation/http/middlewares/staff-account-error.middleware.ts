import type { ErrorRequestHandler } from 'express';
import { InvalidStaffAccountInputError } from '../../../application/errors/invalid-staff-account-input.error.js';
import { StaffAccountConflictError } from '../../../application/errors/staff-account-conflict.error.js';

// Gắn cuối route /staff, trước error handler tổng quát của auth router.
export const staffAccountErrorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) { next(error); return; }
  res.set('Cache-Control', 'no-store');
  if (error instanceof InvalidStaffAccountInputError) {
    res.status(400).json({ error: {
      code: error.code, message: 'Dữ liệu tạo nhân viên không hợp lệ',
      details: [{ field: error.field, message: error.message }],
    } });
    return;
  }
  if (error instanceof StaffAccountConflictError) {
    res.status(409).json({ error: { code: error.code, field: error.field, message: error.message } });
    return;
  }

  // Các lỗi parser không được biến thành INTERNAL_ERROR hoặc phản chiếu body.
  const parserType = typeof error === 'object' && error !== null && 'type' in error ? error.type : undefined;
  if (parserType === 'entity.too.large') {
    res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Nội dung yêu cầu vượt giới hạn 8 KB' } });
    return;
  }
  if (parserType === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Nội dung JSON không hợp lệ' } });
    return;
  }
  if (parserType === 'encoding.unsupported' || parserType === 'charset.unsupported') {
    res.status(415).json({ error: { code: 'UNSUPPORTED_ENCODING', message: 'Yêu cầu phải dùng JSON UTF-8, không nén' } });
    return;
  }
  if(error) console.error('STAFF_ACCOUNT_REQUEST_FAILED',{name:error instanceof Error?error.name:'Unknown'});
  // 401/403 do authorizationErrorHandler đã có xử lý; lỗi khác đi handler chung.
  next(error);
};
