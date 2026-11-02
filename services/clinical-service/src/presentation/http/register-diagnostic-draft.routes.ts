import { json, type Router } from 'express';
import type { DiagnosticDraftUseCases } from '../../application/usecases/diagnostic-draft.use-cases.js';
import { bearer, requireJson } from './clinical-request.js';
export function registerDiagnosticDraftRoutes(
  router: Router,
  useCases: DiagnosticDraftUseCases,
) {
  router.get('/visits/:id/diagnostic-services', async (req, res) =>
    res.json({ data: await useCases.services(bearer(req), req.params.id, req.query) }),
  );
  router.get('/visits/:id/diagnostic-orders/draft', async (req, res) =>
    res.json({ data: await useCases.read(bearer(req), req.params.id, req.query) }),
  );
  router.put(
    '/visits/:id/diagnostic-orders/draft',
    requireJson,
    json({ limit: '256kb', inflate: false, strict: true }),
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
  router.get('/visits/:id/diagnostic-orders/draft/history', async (req, res) => {
    const h = await useCases.history(bearer(req), req.params.id, req.query);
    res.json({
      data: h.items,
      pagination: { page: h.page, limit: h.limit, hasMore: h.hasMore },
    });
  });
}
