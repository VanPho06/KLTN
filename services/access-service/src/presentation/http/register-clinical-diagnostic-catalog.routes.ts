import type { Router, Request } from 'express';
import { timingSafeEqual } from 'node:crypto';
import type { ClinicalDiagnosticCatalogUseCases } from '../../application/usecases/clinical-diagnostic-catalog.use-cases.js';
import { CatalogError } from '../../application/errors/catalog.error.js';
export function registerClinicalDiagnosticCatalogRoutes(
  router: Router,
  useCases: ClinicalDiagnosticCatalogUseCases,
  secret: string,
) {
  if (!/^[a-f0-9]{64}$/i.test(secret)) throw new Error('ACCESS_S3_SHARED_KEY không hợp lệ');
  const key = Buffer.from(secret, 'hex');
  function token(req: Request) {
    const supplied = req.get('x-shms-service-key');
    if (
      !supplied ||
      !/^[a-f0-9]{64}$/i.test(supplied) ||
      !timingSafeEqual(Buffer.from(supplied, 'hex'), key)
    )
      throw new CatalogError('AUTHENTICATION_REQUIRED', 'Service không được phép');
    const value = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(
      req.get('authorization') ?? '',
    )?.[1];
    
    if (!value || value.length > 8192)
      throw new CatalogError('AUTHENTICATION_REQUIRED', 'Cần access token');
    return value;
  }
  router.get('/visits/:id/diagnostic-services', async (req, res) => {
    const data = await useCases.search(token(req), req.params.id, req.query);
    res.set('Cache-Control', 'no-store').json({ data });
  });
  router.get('/visits/:id/diagnostic-services/resolve', async (req, res) => {
    const data = await useCases.resolve(token(req), req.params.id, req.query);
    res.set('Cache-Control', 'no-store').json({ data });
  });
}
