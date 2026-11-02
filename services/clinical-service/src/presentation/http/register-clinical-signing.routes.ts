import { json, type Router } from 'express';
import type { ClinicalSigningUseCases } from '../../application/usecases/clinical-signing.use-cases.js';
import { bearer, requireJson } from './clinical-request.js';

export function registerClinicalSigningRoutes(router: Router, useCases: ClinicalSigningUseCases): void {
  router.get('/visits/:id/record/sign-readiness', async (req, res) => {
    const data = await useCases.readiness(bearer(req), req.params.id, req.query);
    res.json({ data });
  });
  router.post('/visits/:id/record/sign', requireJson, json({ limit: '1kb', inflate: false, strict: true }), async (req, res) => {
    const result = await useCases.sign(
      bearer(req), req.params.id, req.body, req.query, req.get('idempotency-key'), res.locals.correlationId,
    );
    res.location(`/clinical/visits/${result.summary.visitId}/record/signed/latest`)
      .status(200).json({ data: result.summary, replayed: result.replayed });
  });
  router.get('/visits/:id/record/signed/latest', async (req, res) => {
    const data = await useCases.latestSigned(bearer(req), req.params.id, req.query);
    res.json({ data });
  });
}
