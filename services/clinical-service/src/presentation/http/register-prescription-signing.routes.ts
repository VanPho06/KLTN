import { json, type Router } from 'express';
import type { PrescriptionSigningUseCases } from '../../application/usecases/prescription-signing.use-cases.js';
import { bearer, requireJson } from './clinical-request.js';
export function registerPrescriptionSigningRoutes(
  router: Router,
  useCases: PrescriptionSigningUseCases,
) {
  router.get('/visits/:id/prescriptions', async (req, res) =>
    res.json({ data: await useCases.list(bearer(req), req.params.id, req.query) }),
  );
  router.get('/visits/:id/prescriptions/:prescriptionId/sign-readiness', async (req, res) =>
    res.json({
      data: await useCases.readiness(
        bearer(req),
        req.params.id,
        req.params.prescriptionId,
        req.query,
      ),
    }),
  );
  router.post(
    '/visits/:id/prescriptions/:prescriptionId/sign',
    requireJson,
    json({ limit: '4kb', inflate: false, strict: true }),
    async (req, res) => {
      const result = await useCases.sign(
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
  router.get('/visits/:id/prescriptions/:prescriptionId', async (req, res) =>
    res.json({
      data: await useCases.read(bearer(req), req.params.id, req.params.prescriptionId, req.query),
    }),
  );
}
