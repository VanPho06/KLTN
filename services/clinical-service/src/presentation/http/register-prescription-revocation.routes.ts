import { json, type Router } from 'express';
import type { PrescriptionRevocationUseCases } from '../../application/usecases/prescription-revocation.use-cases.js';
import { bearer, requireJson } from './clinical-request.js';
export function registerPrescriptionRevocationRoutes(
  router: Router,
  useCases: PrescriptionRevocationUseCases,
) {
  router.get('/visits/:id/prescriptions/:prescriptionId/revoke-readiness', async (req, res) => {
    res.json({
      data: await useCases.readiness(
        bearer(req),
        req.params.id,
        req.params.prescriptionId,
        req.query,
      ),
    });
  });
  router.post(
    '/visits/:id/prescriptions/:prescriptionId/revoke',
    requireJson,
    json({ limit: '8kb', inflate: false, strict: true }),
    async (req, res) => {
      const result = await useCases.revoke(
        bearer(req),
        req.params.id,
        req.params.prescriptionId,
        req.body,
        req.query,
        req.get('idempotency-key'),
        res.locals.correlationId,
      );
      res
        .status(result.replayed ? 200 : 201)
        .json({ data: result.summary, replayed: result.replayed });
    },
  );
}
