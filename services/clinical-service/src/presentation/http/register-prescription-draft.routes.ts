import { json, type Router } from 'express';
import type { PrescriptionDraftUseCases } from '../../application/usecases/prescription-draft.use-cases.js';
import { bearer, requireJson } from './clinical-request.js';
export function registerPrescriptionDraftRoutes(
  router: Router,
  useCases: PrescriptionDraftUseCases,
) {
  router.get('/visits/:id/prescribing-drugs', async (req, res) =>
    res.json({ data: await useCases.drugs(bearer(req), req.params.id, req.query) }),
  );
  router.get('/visits/:id/prescriptions/draft', async (req, res) =>
    res.json({ data: await useCases.read(bearer(req), req.params.id, req.query) }),
  );
  router.put(
    '/visits/:id/prescriptions/draft',
    requireJson,
    json({ limit: '600kb', inflate: false, strict: true }),
    async (req, res) => {
      const result = await useCases.save(
        bearer(req),
        req.params.id,
        req.body,
        req.query,
        req.get('idempotency-key'),
        res.locals.correlationId,
      );
      res
        .status(result.summary.created && !result.replayed ? 201 : 200)
        .json({ data: result.summary, replayed: result.replayed });
    },
  );
  router.get('/visits/:id/prescriptions/draft/history', async (req, res) => {
    const h = await useCases.history(bearer(req), req.params.id, req.query);
    res.json({ data: h.items, pagination: { page: h.page, limit: h.limit, hasMore: h.hasMore } });
  });
}
