import { Router, type Request, type ErrorRequestHandler } from 'express';
import type { ReadCatalogUseCase } from '../../application/usecases/read-catalog.use-case.js';
import { CatalogError } from '../../application/errors/catalog.error.js';
function bearer(req: Request) {
  const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.get('authorization') ?? '');
  if (!match?.[1] || match[1].length > 8192) throw new CatalogError('AUTHENTICATION_REQUIRED', 'Vui lòng gửi access token');
  return match[1];
}
export function createCatalogRouter(useCase: ReadCatalogUseCase) {
  const router = Router();
  router.get('/facility', async (req, res) => { res.json({ data: await useCase.facility(bearer(req), req.query) }); });
  for (const kind of ['departments', 'specialties', 'rooms'] as const) {
    router.get(`/${kind}`, async (req, res) => {
      const result = await useCase.list(bearer(req), kind, req.query);
      res.json({ data: result.items, pagination: { page: result.page, limit: result.limit, hasMore: result.hasMore } });
    });
    router.get(`/${kind}/:id`, async (req, res) => { res.json({ data: await useCase.detail(bearer(req), kind, req.params.id, req.query) }); });
  }
  const errors: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
    if (error instanceof CatalogError) {
      const statuses = {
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

      } as const;
      const status = statuses[error.code]; if (status === 401) res.set('WWW-Authenticate', 'Bearer');
      res.status(status).json({ error: { code: error.code, message: error.message } }); return;
    }
    console.error('CATALOG_READ_FAILED', { errorName: error instanceof Error ? error.name : 'UnknownError' });
    res.status(503).json({ error: { code: 'CATALOG_UNAVAILABLE', message: 'Chưa thể đọc danh mục' } });
  };
  router.use(errors);
  return router;
}
