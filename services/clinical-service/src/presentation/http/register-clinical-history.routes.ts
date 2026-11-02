import type { Router } from 'express';
import type { ClinicalHistoryUseCases } from '../../application/usecases/clinical-history.use-cases.js';
import { bearer } from './clinical-request.js';

export function registerClinicalHistoryRoutes(
  router: Router,
  history: ClinicalHistoryUseCases,
): void {
  router.get('/visits/:id/patient-history', async (req, res) => {
    const data = await history.list(
      bearer(req),
      req.params.id,
      req.query,
      res.locals.correlationId,
    );
    res.json({ data });
  });
  router.get('/visits/:id/patient-history/:recordId', async (req, res) => {
    const data = await history.detail(
      bearer(req),
      req.params.id,
      req.params.recordId,
      req.query,
      res.locals.correlationId,
    );
    res.json({ data });
  });
}
