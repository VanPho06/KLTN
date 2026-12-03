import { json, type Router } from 'express';
import type { DiagnosticIssueUseCases } from '../../application/usecases/diagnostic-issue.use-cases.js';
import { bearer, requireJson } from './clinical-request.js';
export function registerDiagnosticIssueRoutes(
  router: Router,
  useCases: DiagnosticIssueUseCases,
) {
  router.post(
    '/visits/:id/diagnostic-orders/issue',
    requireJson,
    json({ limit: '8kb', inflate: false, strict: true }),
    async (req, res) => {
      const r = await useCases.issue(
        bearer(req),
        req.params.id,
        req.body,
        req.query,
        req.get('idempotency-key'),
        res.locals.correlationId,
      );
      res
        .location(`/clinical/visits/${req.params.id}/diagnostic-orders/${r.summary.orderId}`)
        .status(r.replayed ? 200 : 201)
        .json({ data: r.summary, replayed: r.replayed });
    },
  );
  router.post('/visits/:id/diagnostic-orders/:orderId/items/:itemId/cancel',requireJson,json({limit:'4kb',inflate:false,strict:true}),async(req,res)=>res.json({data:await useCases.cancel(bearer(req),req.params.id,req.params.orderId,req.params.itemId,req.body,req.query)}));
  router.get('/visits/:id/diagnostic-orders', async (req, res) => {
    const r = await useCases.list(bearer(req), req.params.id, req.query);
    res.json({
      data: r.items,
      pagination: { page: r.page, limit: r.limit, hasMore: r.hasMore },
    });
  });
  // Register after S3.15's /draft route so it remains a named resource, not an orderId.
  router.get('/visits/:id/diagnostic-orders/:orderId', async (req, res) =>
    res.json({
      data: await useCases.detail(bearer(req), req.params.id, req.params.orderId, req.query),
    }),
  );
}
