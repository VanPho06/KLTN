import { Router, json, type ErrorRequestHandler } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { AuthorizeS2CatalogUseCase, type S2CatalogAuthorizationDependencies } from '../../../application/usecases/authorize-s2-catalog.use-case.js';
import { AccessAuthenticationError } from '../../../application/errors/access-authentication.error.js';
import { PermissionDeniedError } from '../../../application/errors/permission-denied.error.js';
import { isPermissionCode } from '../../../domain/authorization/permission-registry.js';
export function createS6BillingAuthorizationRouter(dependencies: S2CatalogAuthorizationDependencies, secret: string) {
    if (!/^[a-f0-9]{64}$/i.test(secret))
        throw Error('IAM_S6_SHARED_KEY phải là 64 ký tự hex');
    const key = Buffer.from(secret, 'hex'), authorize = new AuthorizeS2CatalogUseCase(dependencies), router = Router();
    router.use((_q, r, next) => { r.set('Cache-Control', 'no-store'); next(); });
    router.post('/authorize', (q, r, next) => { const provided = q.get('x-shms-service-key'); if (!provided || !/^[a-f0-9]{64}$/i.test(provided) || !timingSafeEqual(Buffer.from(provided, 'hex'), key)) {
        r.status(401).json({ error: { code: 'INTERNAL_CALLER_UNAUTHORIZED' } });
        return;
    } if (!q.is('application/json')) {
        r.status(415).json({ error: { code: 'UNSUPPORTED_MEDIA_TYPE' } });
        return;
    } if (q.body !== undefined || q.readableEnded) {
        next(Error('Mount trước JSON parser'));
        return;
    } next(); }, json({ limit: '2kb', inflate: false, strict: true }), async (q, r) => {
        const body: unknown = q.body;
        if (typeof body !== 'object' || body === null || Array.isArray(body) || Object.keys(body).length !== 1 || !('permission' in body) || !isPermissionCode(body.permission) || !body.permission.startsWith('bil.')) {
            r.status(400).json({ error: { code: 'INVALID_AUTHORIZATION_REQUEST' } });
            return;
        }
        const token = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(q.get('authorization') ?? '')?.[1];
        if (!token || token.length > 8192)
            throw new AccessAuthenticationError('AUTHENTICATION_REQUIRED');
        r.json({ data: await authorize.execute(token, body.permission) });
    });
    const errors: ErrorRequestHandler = (e: unknown, _q, r, _next) => { if (e instanceof AccessAuthenticationError) {
        r.status(401).json({ error: { code: e.code, message: e.message } });
        return;
    } if (e instanceof PermissionDeniedError) {
        r.status(403).json({ error: { code: 'FORBIDDEN' } });
        return;
    } if (typeof e === 'object' && e !== null && 'type' in e && (e.type === 'entity.parse.failed' || e.type === 'entity.too.large')) {
        r.status(e.type === 'entity.too.large' ? 413 : 400).json({ error: { code: 'INVALID_BODY' } });
        return;
    } console.error('S6_IAM_AUTH_FAILED', { name: e instanceof Error ? e.name : 'Unknown' }); r.status(503).json({ error: { code: 'IAM_UNAVAILABLE' } }); };
    router.use(errors);
    return router;
}
