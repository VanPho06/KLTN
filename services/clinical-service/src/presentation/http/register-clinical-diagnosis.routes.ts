import { json, type Router } from 'express';
import type { ClinicalDiagnosisUseCases } from '../../application/usecases/clinical-diagnosis.use-cases.js';
import { bearer, requireJson } from './clinical-request.js';
export function registerClinicalDiagnosisRoutes(
  router: Router,
  diagnoses: ClinicalDiagnosisUseCases,
): void {
  router.get('/visits/:id/record/diagnoses', async (req, res) => {
    res.json({ data: await diagnoses.read(bearer(req), req.params.id, req.query) });
  });
  router.put(
    '/visits/:id/record/diagnoses',
    requireJson,
    json({ limit: '160kb', inflate: false, strict: true }),
    async (req, res) => {
      const result = await diagnoses.save(
        bearer(req),
        req.params.id,
        req.body,
        req.query,
        req.get('idempotency-key'),
        res.locals.correlationId,
      );
      res.status(200).json({ data: result.summary, replayed: result.replayed });
    },
  );
  router.get('/visits/:id/record/diagnoses/history', async (req, res) => {
    const result = await diagnoses.history(bearer(req), req.params.id, req.query);
    res.json({
      data: result.items,
      pagination: { page: result.page, limit: result.limit, hasMore: result.hasMore },
    });
  });
}
