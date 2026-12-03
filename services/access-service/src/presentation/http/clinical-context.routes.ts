import type { ClinicalDiagnosticCatalogUseCases } from '../../application/usecases/clinical-diagnostic-catalog.use-cases.js';
import { registerClinicalDiagnosticCatalogRoutes } from './register-clinical-diagnostic-catalog.routes.js';
import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import type { ClinicalVisitContextUseCase } from '../../application/usecases/clinical-visit-context.use-case.js';
import { CatalogError } from '../../application/errors/catalog.error.js';
import { catalogErrorHandler } from './catalog-error.middleware.js';
export function createClinicalContextRouter(
  useCase: Pick<ClinicalVisitContextUseCase, 'execute'>,
  secret: string,
  diagnosticCatalog?: ClinicalDiagnosticCatalogUseCases,
) {
  if (!/^[a-f0-9]{64}$/i.test(secret))
    throw new Error('ACCESS_S3_SHARED_KEY phải là 64 ký tự hex');
  const key = Buffer.from(secret, 'hex'),
    router = Router();
  router.get('/visits/:id/clinical-context', async (req, res) => {
    const provided = req.get('x-shms-service-key');
    if (
      !provided ||
      !/^[a-f0-9]{64}$/i.test(provided) ||
      !timingSafeEqual(Buffer.from(provided, 'hex'), key)
    ) {
      res.status(401).json({
        error: { code: 'INTERNAL_CALLER_UNAUTHORIZED', message: 'Service không được phép' },
      });
      return;
    }
    const token = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(
      req.get('authorization') ?? '',
    )?.[1];
    if (!token || token.length > 8192)
      throw new CatalogError('AUTHENTICATION_REQUIRED', 'Cần access token');
    if (
      Object.keys(req.query).length !== 1 ||
      (req.query.intent !== 'NURSING_READ' &&
        req.query.intent !== 'NURSING_WRITE' &&
        req.query.intent !== 'NURSING_DOCTOR_READ' &&
        req.query.intent !== 'DIAGNOSTIC_ISSUE' &&
        req.query.intent !== 'DIAGNOSTIC_CANCEL' &&
        req.query.intent !== 'DIAGNOSTIC_READ' &&
        req.query.intent !== 'DIAGNOSTIC_WRITE' &&
        req.query.intent !== 'PRESCRIPTION_REPLACE' &&
        req.query.intent !== 'PRESCRIPTION_REVOKE' &&
        req.query.intent !== 'PRESCRIPTION_SIGN' &&
        req.query.intent !== 'PRESCRIPTION_READ' &&
        req.query.intent !== 'PRESCRIPTION_WRITE' &&
        req.query.intent !== 'AMEND' &&
        req.query.intent !== 'DIAGNOSIS_READ' &&
        req.query.intent !== 'DIAGNOSIS_WRITE' &&
        req.query.intent !== 'HISTORY_READ' &&
        req.query.intent !== 'OPEN' &&
        req.query.intent !== 'READ' &&
        req.query.intent !== 'SAVE_DRAFT' &&
        req.query.intent !== 'ROOM_WORKFLOW' &&
        req.query.intent !== 'SIGN' &&
        req.query.intent !== 'OBSERVATION_READ' &&
        req.query.intent !== 'OBSERVATION_RECORD' &&
        req.query.intent !== 'OBSERVATION_CORRECT' &&
        req.query.intent !== 'OBSERVATION_VOID' &&
        req.query.intent !== 'ALERT_READ' &&
        req.query.intent !== 'ALERT_CREATE' &&
        req.query.intent !== 'ALERT_UPDATE' &&
        req.query.intent !== 'ALERT_VERIFY' &&
        req.query.intent !== 'ALERT_RESOLVE' &&
        req.query.intent !== 'ALERT_VOID')
    )
      throw new CatalogError('INVALID_QUERY', 'Intent clinical không hợp lệ');
    res.json({ data: await useCase.execute(token, req.params.id, req.query.intent) });
  });
  if (diagnosticCatalog)
    registerClinicalDiagnosticCatalogRoutes(router, diagnosticCatalog, secret);
  router.use(catalogErrorHandler);
  return router;
}
// SHMS Clinical Pause Resume patch: v1
