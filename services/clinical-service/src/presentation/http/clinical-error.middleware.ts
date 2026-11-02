import type { ErrorRequestHandler } from 'express';
import {
  ClinicalError,
  type ClinicalErrorCode,
} from '../../application/errors/clinical.error.js';
const statuses: Record<ClinicalErrorCode, number> = {
  DIAGNOSTIC_DRAFT_EMPTY: 409,
  DIAGNOSTIC_ORDER_NOT_FOUND: 404,
  DIAGNOSTIC_ORDER_LIMIT_REACHED: 409,

  DIAGNOSTIC_CATALOG_UNAVAILABLE: 503,
  DIAGNOSTIC_SERVICE_UNAVAILABLE: 409,
  DIAGNOSTIC_CATALOG_CHANGED: 409,
  DIAGNOSTIC_DATA_INCONSISTENT: 409,
  DIAGNOSTIC_NO_CHANGE: 409,
  DIAGNOSTIC_AUTHOR_MISMATCH: 409,

  PRESCRIPTION_NOT_REVOKED: 409,
  PRESCRIPTION_REPLACEMENT_EXISTS: 409,
  PRESCRIPTION_REPLACEMENT_NOT_ALLOWED: 409,
  PRESCRIPTION_REPLACEMENT_LIMIT_REACHED: 409,
  PRESCRIPTION_ALREADY_REVOKED: 409,
  PRESCRIPTION_NOT_SIGNED: 409,
  PRESCRIPTION_REVOCATION_NOT_ALLOWED: 409,
  PRESCRIPTION_NOT_FOUND: 404,
  PRESCRIPTION_ALREADY_SIGNED: 409,
  PRESCRIPTION_CATALOG_CHANGED: 409,
  PRESCRIPTION_SIGNING_REQUIREMENTS_NOT_MET: 409,

  DRUG_CATALOG_UNAVAILABLE: 503,
  DRUG_NOT_AVAILABLE: 409,
  PRESCRIPTION_DATA_INCONSISTENT: 409,
  PRESCRIPTION_NO_CHANGE: 409,
  PRESCRIPTION_AUTHOR_MISMATCH: 409,

  AMENDMENT_REQUIRES_V4: 409,
  AMENDMENT_NO_CHANGE: 409,
  DIAGNOSIS_NO_CHANGE: 409,
  ALERT_DATA_INCONSISTENT: 409,
  ALERT_LIMIT_REACHED: 409,
  ALERT_NOT_FOUND: 404,
  INVALID_ALERT_STATE: 409,
  ALERT_NO_CHANGE: 409,
  DUPLICATE_ALERT_CODE: 409,
  ALERT_REVIEW_REQUIRED: 400,
  ALERT_REVIEW_STALE: 409,
  OBSERVATION_DATA_INCONSISTENT: 409,
  OBSERVATION_LIMIT_REACHED: 409,
  OBSERVATION_NOT_FOUND: 404,
  OBSERVATION_NOT_CURRENT: 409,
  SIGNING_REQUIREMENTS_NOT_MET: 409,
  SIGNED_VERSION_NOT_FOUND: 404,
  SIGNED_VERSION_INTEGRITY_ERROR: 409,
  INVALID_RECORD_STATE: 409,
  IDEMPOTENCY_CONFLICT: 409,
  VERSION_LIMIT_REACHED: 409,
  INVALID_INPUT: 400,
  AUTHENTICATION_REQUIRED: 401,
  INVALID_ACCESS_TOKEN: 401,
  ACCESS_TOKEN_EXPIRED: 401,
  FORBIDDEN: 403,
  VISIT_NOT_FOUND: 404,
  RECORD_NOT_FOUND: 404,
  INVALID_VISIT_STATE: 409,
  VERSION_CONFLICT: 409,
  RECORD_DATA_INCONSISTENT: 409,
  VISIT_DATA_INCONSISTENT: 409,
  FACILITY_NOT_AVAILABLE: 409,
  IAM_UNAVAILABLE: 503,
  ACCESS_UNAVAILABLE: 503,
  CLINICAL_UNAVAILABLE: 503,
};
export const clinicalErrorHandler: ErrorRequestHandler = (e: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(e);
    return;
  }
  if (e instanceof ClinicalError) {
    const status = statuses[e.code];
    if (status === 401) res.set('WWW-Authenticate', 'Bearer');
    res.status(status).json({
      error: { code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) },
      correlationId: res.locals.correlationId,
    });
    return;
  }
  const type = e && typeof e === 'object' && 'type' in e ? e.type : undefined;
  if (type === 'entity.too.large') {
    res.status(413).json({
      error: { code: 'PAYLOAD_TOO_LARGE', message: 'Body vượt giới hạn của endpoint' },
    });
    return;
  }
  if (type === 'encoding.unsupported' || type === 'charset.unsupported') {
    res.status(415).json({
      error: { code: 'UNSUPPORTED_ENCODING', message: 'Không nhận body nén/charset này' },
    });
    return;
  }
  if (
    type === 'entity.parse.failed' ||
    type === 'request.aborted' ||
    type === 'request.size.invalid'
  ) {
    res.status(400).json({ error: { code: 'INVALID_JSON', message: 'JSON không hợp lệ' } });
    return;
  }
  console.error('CLINICAL_REQUEST_FAILED', {
    errorName: e instanceof Error ? e.name : 'UnknownError',
    correlationId: res.locals.correlationId,
  });
  res.status(503).json({
    error: { code: 'CLINICAL_UNAVAILABLE', message: 'Chưa thể xử lý phiếu khám' },
    correlationId: res.locals.correlationId,
  });
};
