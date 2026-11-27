import { Router, json } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { Types } from 'mongoose';
import { StaffModel } from '../../../infrastructure/database/mongoose/models/staff.model.js';
import { AuthorizeS2CatalogUseCase, type S2CatalogAuthorizationDependencies } from '../../../application/usecases/authorize-s2-catalog.use-case.js';
/** Internal only: S4 must not infer jobType/status from a caller-supplied staffId. */
export function createS4StaffVerificationRouter(dependencies: S2CatalogAuthorizationDependencies, secret: string) {
    if (!/^[a-f0-9]{64}$/i.test(secret)) throw new Error('IAM_S4_SHARED_KEY_INVALID');
    const expected = Buffer.from(secret, 'hex'); const router = Router();
    const authorization = new AuthorizeS2CatalogUseCase(dependencies);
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
            const decision = await authorization.execute(
                token,
                'dia.catalog.manage'
            );

            const row = await StaffModel.findOne({
                _id: new Types.ObjectId(staffId),
                facilityId: new Types.ObjectId(decision.facilityId),
                status: 'ACTIVE',
                jobType: role
            })
                .select('_id facilityId jobType status')
                .lean()
                .exec();

            if (!row) {
                res.status(403).json({
                    error: { code: 'STAFF_NOT_ELIGIBLE' }
                });
                return;
            }

            res.json({
                data: {
                    staffId: row._id.toHexString(),
                    facilityId: row.facilityId.toString(),
                    jobType: row.jobType,
                    status: row.status
                }
            });
        } catch {
            res.status(403).json({
                error: { code: 'FORBIDDEN' }
            });
        }
    });
    return router;
}
