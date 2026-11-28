import { Router, json } from 'express';
import { timingSafeEqual } from 'node:crypto';
import type {
    VerifyDiagnosticStaffUseCase
} from '../../../application/usecases/verify-diagnostic-staff.use-case.js';

import {
    AccessAuthenticationError
} from '../../../application/errors/access-authentication.error.js';

import {
    PermissionDeniedError
} from '../../../application/errors/permission-denied.error.js';
import { type S2CatalogAuthorizationDependencies } from '../../../application/usecases/authorize-s2-catalog.use-case.js';
/** Internal only: S4 must not infer jobType/status from a caller-supplied staffId. */
export function createS4StaffVerificationRouter(useCase: Pick<VerifyDiagnosticStaffUseCase, 'execute'>,
    secret: string) {
    if (!/^[a-f0-9]{64}$/i.test(secret)) throw new Error('IAM_S4_SHARED_KEY_INVALID');
    const expected = Buffer.from(secret, 'hex'); const router = Router();

    router.post('/verify', (req, res, next) => {
        const value = req.get('x-shms-service-key');
        if (!value || !/^[a-f0-9]{64}$/i.test(value) || !timingSafeEqual(expected, Buffer.from(value, 'hex'))) {
            res.status(401).json({ error: { code: 'INTERNAL_CALLER_UNAUTHORIZED' } }); return;
        }
        next();
    }, json({ limit: '2kb', strict: true, inflate: false }), async (req, res) => {
        const token = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(req.get('authorization') ?? '')?.[1];
        if (!token) { res.status(401).json({ error: { code: 'AUTHENTICATION_REQUIRED' } }); return; }
        const b: unknown = req.body;
        if (!b || typeof b !== 'object' || Array.isArray(b)) {
            res.status(400).json({ error: { code: 'INVALID_INPUT' } }); return;
        }
        const body = b as Record<string, unknown>;
        const staffId = body.staffId;
        const role = body.role;

        if (
            Object.keys(body).some(
                k => !['staffId', 'role'].includes(k)
            ) ||
            typeof staffId !== 'string' ||
            !/^[a-f0-9]{24}$/i.test(staffId) ||
            (role !== 'DOCTOR' && role !== 'TECHNICIAN')
        ) {
            res.status(400).json({
                error: { code: 'INVALID_INPUT' }
            });
            return;
        }
        try {
            const staff = await useCase.execute(
                token,
                staffId,
                role
            );

            res.json({ data: staff });
        } catch (error) {
            if (error instanceof AccessAuthenticationError) {
                res.status(401).json({
                    error: {
                        code: error.code,
                        message: error.message
                    }
                });

                return;
            }

            if (error instanceof PermissionDeniedError) {
                res.status(403).json({
                    error: { code: 'FORBIDDEN' }
                });

                return;
            }

            res.status(503).json({
                error: {
                    code: 'IAM_UNAVAILABLE'
                }
            });
        }
    });
    return router;
}
