import { json, type Router } from 'express';
import type { PrescriptionReplacementUseCases } from '../../application/usecases/prescription-replacement.use-cases.js';
import { bearer, requireJson } from './clinical-request.js';
export function registerPrescriptionReplacementRoutes(
  router: Router,
  useCases: PrescriptionReplacementUseCases,
) {
  router.get(
    '/visits/:id/prescriptions/:prescriptionId/replacement-readiness',
    async (req, res) => {
      res.json({
        data: await useCases.readiness(
          bearer(req),
          req.params.id,
          req.params.prescriptionId,
          req.query,
        ),
      });
    },
  );
  router.post(
    '/visits/:id/prescriptions/:prescriptionId/replacements',
    requireJson,
    json({ limit: '600kb', inflate: false, strict: true }),
    async (req, res) => {
      const result = await useCases.create(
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
