import { Router, json, type ErrorRequestHandler } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { AuthorizeS2CatalogUseCase, type S2CatalogAuthorizationDependencies } from '../../../application/usecases/authorize-s2-catalog.use-case.js';
import { AccessAuthenticationError } from '../../../application/errors/access-authentication.error.js';
import { PermissionDeniedError } from '../../../application/errors/permission-denied.error.js';
import { isPermissionCode,type PermissionCode } from '../../../domain/authorization/permission-registry.js';

export function createS2CatalogAuthorizationRouter(dependencies: S2CatalogAuthorizationDependencies, secret: string,allowedPermissions?: readonly PermissionCode[]) {
  if (!/^[a-f0-9]{64}$/i.test(secret)) throw new Error('IAM_S2_SHARED_KEY phải là 64 ký tự hex');
  const key = Buffer.from(secret, 'hex');
  const authorize = new AuthorizeS2CatalogUseCase(dependencies);
  const router = Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.post('/authorize', (req, res, next) => {
    const provided = req.get('x-shms-service-key');
    if (!provided || !/^[a-f0-9]{64}$/i.test(provided) || !timingSafeEqual(Buffer.from(provided, 'hex'), key)) {
      res.status(401).json({ error: { code: 'INTERNAL_CALLER_UNAUTHORIZED', message: 'Service không được phép' } }); return;
    }
    if (!req.is('application/json')) {
      res.status(415).json({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Yêu cầu application/json' } }); return;
    }
    if (req.body !== undefined || req.readableEnded) {
      next(new Error('Mount internal S2 router trước parser JSON toàn app')); return;
    }
    next();
  }, json({ limit: '2kb', inflate: false, strict: true }), async (req, res) => {
    const body: unknown = req.body;
    if (typeof body !== 'object' || body === null || Array.isArray(body) ||
        !('permission' in body) || !isPermissionCode(body.permission) ||
        (body.permission === 'vis.department.overview'
          ? allowedPermissions !== undefined || Object.keys(body).length !== 2 || !('departmentId' in body) || typeof body.departmentId !== 'string' || !/^[a-f0-9]{24}$/.test(body.departmentId)
          : Object.keys(body).length !== 1) ||
        (allowedPermissions !== undefined &&!allowedPermissions.includes(body.permission))) {
      res.status(400).json({ error: { code: 'INVALID_AUTHORIZATION_REQUEST', message: 'Yêu cầu quyền không hợp lệ' } }); return;
    }
    const header = req.get('authorization') ?? '';
    const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(header);
    const token = match?.[1];
    if (!token || token.length > 8192) throw new AccessAuthenticationError('AUTHENTICATION_REQUIRED');
    res.status(200).json({ data: await authorize.execute(token, body.permission, body.permission === 'vis.department.overview' && 'departmentId' in body ? String(body.departmentId) : undefined) });
  });
  const errors: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
    if (error instanceof AccessAuthenticationError) {
      res.status(401).json({ error: { code: error.code, message: error.message } }); return;
    }
    if (error instanceof PermissionDeniedError) {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Không có quyền xem danh mục tại cơ sở' } }); return;
    }
    const type = typeof error === 'object' && error !== null && 'type' in error ? error.type : undefined;
    const parserStatus = type === 'entity.too.large' ? 413 : type === 'encoding.unsupported' || type === 'charset.unsupported' ? 415 : type === 'entity.parse.failed' ? 400 : null;
    if (parserStatus) { res.status(parserStatus).json({ error: { code: 'INVALID_INTERNAL_BODY', message: 'Body không hợp lệ' } }); return; }
    // Không in request, JWT, service key hoặc lỗi chứa credentials.
    console.error('S2_AUTHORIZATION_FAILED', { errorName: error instanceof Error ? error.name : 'UnknownError' });
    res.status(503).json({ error: { code: 'IAM_UNAVAILABLE', message: 'Chưa thể xác minh quyền' } });
  };
  router.use(errors);
  return router;
}
