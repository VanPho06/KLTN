import type { ErrorRequestHandler } from 'express';
import { CatalogError, type CatalogErrorCode } from '../../application/errors/catalog.error.js';
const statuses: Record<CatalogErrorCode, number> = {
  QUEUE_DOCTOR_BUSY:409,
  QUEUE_ENTRY_NOT_FOUND:404,QUEUE_ALREADY_ACTIVE:409,QUEUE_DATA_INCONSISTENT:409,INVALID_VISIT_STATE:409,QUEUE_DATE_MISMATCH:409,QUEUE_ROOM_BUSY:409,QUEUE_EMPTY:409,INVALID_QUEUE_STATE:409,
  VISIT_NOT_FOUND:404,VISIT_DATA_INCONSISTENT:409,APPOINTMENT_ALREADY_CHECKED_IN:409,CHECKIN_MODE_UNSUPPORTED:409,CHECKIN_DATE_MISMATCH:409,
  RESCHEDULE_SAME_SLOT:409, APPOINTMENT_DATA_INCONSISTENT:409,
  APPOINTMENT_NOT_FOUND:404, PATIENT_NOT_ELIGIBLE:422, PATIENT_APPOINTMENT_CONFLICT:409, SERVICE_NOT_BOOKABLE:422, SLOT_NOT_BOOKABLE:409, INVALID_APPOINTMENT_STATE:409,
  SLOT_NOT_FOUND:404,SLOT_CONFLICT:409,SLOT_IN_USE:409,SLOT_DATA_INCONSISTENT:409,INVALID_SLOT_STATE:409,IDEMPOTENCY_CONFLICT:409,NO_FUTURE_SLOTS:409,
  SCHEDULE_NOT_FOUND:404,SCHEDULE_CONFLICT:409,INVALID_SCHEDULE_STATE:409,SCHEDULE_HAS_SLOTS:409,SCHEDULE_CHECK_LIMIT:409,
  AUTHENTICATION_REQUIRED:401,INVALID_ACCESS_TOKEN:401,ACCESS_TOKEN_EXPIRED:401,FORBIDDEN:403,IAM_UNAVAILABLE:503,
  INVALID_QUERY:400,FACILITY_NOT_AVAILABLE:409,CATALOG_NOT_FOUND:404,INVALID_INPUT:400,VERSION_CONFLICT:409,
  CATALOG_CODE_CONFLICT:409,INVALID_REFERENCE:422,CATALOG_IN_USE:409,CATALOG_STORAGE_NOT_READY:503,VERSION_LIMIT_REACHED:409,INVALID_TRANSACTION:500
};
export const catalogErrorHandler: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) { next(error); return; }
  if (error instanceof CatalogError) {
    const status = statuses[error.code];
    if (status === 401) res.set('WWW-Authenticate','Bearer');
    res.status(status).json({error:{code:error.code,message:error.message},correlationId:res.locals.correlationId}); return;
  }
  const type = error && typeof error === 'object' && 'type' in error ? error.type : undefined;
  if (type === 'entity.too.large') { res.status(413).json({error:{code:'PAYLOAD_TOO_LARGE',message:'Body vượt giới hạn 8kb'}}); return; }
  if (type === 'encoding.unsupported' || type === 'charset.unsupported') { res.status(415).json({error:{code:'UNSUPPORTED_ENCODING',message:'Không nhận body nén hoặc charset không được hỗ trợ'}}); return; }
  if (type === 'entity.parse.failed' || type === 'request.aborted' || type === 'request.size.invalid') {
    res.status(400).json({error:{code:'INVALID_JSON',message:'Body JSON không hợp lệ'}}); return;
  }
  console.error('CATALOG_REQUEST_FAILED',{errorName:error instanceof Error ? error.name : 'UnknownError',correlationId:res.locals.correlationId});
  res.status(503).json({error:{code:'CATALOG_UNAVAILABLE',message:'Chưa thể xử lý danh mục. Kiểm tra trạng thái trước khi gửi lại.'},correlationId:res.locals.correlationId});
};
