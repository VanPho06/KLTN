import { json, type Router } from 'express';
import type { ClinicalAmendmentUseCases } from '../../application/usecases/clinical-amendment.use-cases.js';
import { bearer, requireJson } from './clinical-request.js';
export function registerClinicalAmendmentRoutes(
  router: Router,
  useCases: ClinicalAmendmentUseCases,
): void {
  router.get('/visits/:id/record/versions', async (req, res) => {
    res.json({
      data: await useCases.versions(
        bearer(req),
        req.params.id,
        req.query,
        res.locals.correlationId,
      ),
    });
  });
  router.get('/visits/:id/record/versions/:versionId', async (req, res) => {
    res.json({
      data: await useCases.version(
        bearer(req),
        req.params.id,
        req.params.versionId,
        req.query,
        res.locals.correlationId,
      ),
    });
  });
  router.post(
    '/visits/:id/record/amendments',
    requireJson,
    json({ limit: '160kb', inflate: false, strict: true }),
    async (req, res) => {
      const result = await useCases.amend(
        bearer(req),
        req.params.id,
        req.body,
        req.query,
        req.get('idempotency-key'),
        res.locals.correlationId,
      );
      res
        .location(
          `/clinical/visits/${result.summary.visitId}/record/versions/${result.summary.signedVersionId}`,
        )
        .status(result.replayed ? 200 : 201)
        .json({ data: result.summary, replayed: result.replayed });
    },
  );
}
