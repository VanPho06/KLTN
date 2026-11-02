import { json, type Router } from 'express';
import type { PatientAlertUseCases } from '../../application/usecases/patient-alert.use-cases.js';
import { bearer, requireJson } from './clinical-request.js';
export function registerPatientAlertRoutes(router: Router, useCases: PatientAlertUseCases) {
  const path = '/visits/:id/patient-alerts';
  router.get(path, async (req, res) =>
    res.json({ data: await useCases.list(bearer(req), req.params.id, req.query) }),
  );
  router.get(path + '/:alertId/history', async (req, res) =>
    res.json({
      data: await useCases.history(bearer(req), req.params.id, req.params.alertId, req.query),
    }),
  );
  for (const [suffix, action] of [
    ['', 'CREATE'],
    ['/:alertId/update', 'UPDATE'],
    ['/:alertId/verify', 'VERIFY'],
    ['/:alertId/resolve', 'RESOLVE'],
    ['/:alertId/void', 'VOID'],
  ] as const) {
    router.post(
      path + suffix,
      requireJson,
      json({ limit: '8kb', inflate: false, strict: true }),
      async (req, res) => {
        const r = await useCases.write(
          bearer(req),
          req.params.id,
          action,
          req.body,
          req.get('idempotency-key'),
          req.query,
          res.locals.correlationId,
          req.params.alertId,
        );
        res
          .status(r.replayed ? 200 : action === 'CREATE' ? 201 : 200)
          .json({ data: r.summary, replayed: r.replayed });
      },
    );
  }
}
