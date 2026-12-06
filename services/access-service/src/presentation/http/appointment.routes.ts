import { Router, json, type Request, type RequestHandler, type ErrorRequestHandler } from 'express';
import type { AppointmentUseCases } from '../../application/usecases/appointment.use-cases.js';
import { CatalogError } from '../../application/errors/catalog.error.js';
import { ScheduleRuleError } from '../../domain/scheduling/doctor-schedule.js';
import { SlotRuleError } from '../../domain/scheduling/appointment-slot.js';
import { catalogErrorHandler } from './catalog-error.middleware.js';
import { RescheduleAppointmentUseCase } from '../../application/usecases/reschedule-appointment.use-case.js';
function bearer(req: Request): string {
  const token = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.get('authorization') ?? '')?.[1];
  if (!token || token.length > 8192) throw new CatalogError('AUTHENTICATION_REQUIRED', 'Vui lòng gửi access token');
  return token;
}
const requireJson: RequestHandler = (req, res, next) => {
  bearer(req);
  if (Object.keys(req.query).length) throw new CatalogError('INVALID_QUERY', 'Endpoint ghi không nhận query');
  if (!req.is('application/json')) { res.status(415).json({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Yêu cầu application/json' } }); return; }
  if (req.body !== undefined || req.readableEnded) { res.status(500).json({ error: { code: 'HTTP_CONFIGURATION_ERROR', message: 'Mount appointment router trước JSON parser toàn app' } }); return; }
  next();
};
export function createAppointmentRouter(useCases: AppointmentUseCases,reschedule: RescheduleAppointmentUseCase) {
  const router = Router(), parse = json({ limit: '8kb', inflate: false, strict: true });
  router.get('/patients/:id/booking-eligibility', async (req, res) => {
    res.json({ data: await useCases.patient(bearer(req), req.params.id, req.query) });
  });
  router.post('/appointments', requireJson, parse, async (req, res) => {
    const r = await useCases.create(bearer(req), req.body, req.get('idempotency-key'), res.locals.correlationId);
    res.status(r.replayed ? 200 : 201).json({ data: r.booking, replayed: r.replayed });
  });
  router.get('/appointments', async (req, res) => {
    const r = await useCases.list(bearer(req), req.query);
    res.json({ data: r.items, timeZone: r.timeZone, pagination: { page: r.page, limit: r.limit, hasMore: r.hasMore } });
  });
  router.get('/appointments/:id', async (req, res) => {
    res.json({ data: await useCases.detail(bearer(req), req.params.id, req.query) });
  });
  router.post('/appointments/:id/cancel', requireJson, parse, async (req, res) => {
    const r = await useCases.cancel(bearer(req), req.params.id, req.body, res.locals.correlationId);
    res.json({ data: r.item, changed: r.changed });
  });
  router.post('/appointments/:id/no-show', requireJson, parse, async (req, res) => {
    const r = await useCases.noShow(bearer(req), req.params.id, req.body, res.locals.correlationId);
    res.json({ data: r.item, changed: r.changed });
  });
  router.post('/appointments/:id/reschedule', requireJson, parse, async (req, res) => {
    const r = await reschedule.execute(bearer(req), req.params.id, req.body, req.get('idempotency-key'), res.locals.correlationId);
    res.status(200).json({ data: r.summary, replayed: r.replayed });
  });
  const ruleErrors: ErrorRequestHandler = (e: unknown, _req, res, next) => {
    if (res.headersSent) { next(e); return; }
    if (e instanceof ScheduleRuleError || e instanceof SlotRuleError) { res.status(400).json({ error: { code: 'INVALID_INPUT', message: e.message } }); return; }
    next(e);
  };
  router.use(ruleErrors, catalogErrorHandler);
  return router;
}
