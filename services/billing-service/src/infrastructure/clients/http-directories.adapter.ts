import type { AuthorizationPort, AccessDirectoryPort } from '../../application/ports/directory.port.js';
import type { Actor, Permission, ServiceRef, VisitRef } from '../../application/dto/contracts.js';
import { BillingError, check } from '../../domain/errors.js';
import { id, instant, text } from '../../application/validation/input.js';
function record(v: unknown): Record<string, unknown> { check(v !== null && typeof v === 'object' && !Array.isArray(v), 'UPSTREAM_CONTRACT_INVALID', 'Dữ liệu service không hợp lệ', 503); return v as Record<string, unknown>; }
async function request(url: string, init: RequestInit) { let r: Response; try {
    r = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(5000) });
}
catch {
    throw new BillingError('UPSTREAM_UNAVAILABLE', 'Không kết nối được service', 503);
} if (r.status === 401 || r.status === 403)
    throw new BillingError(r.status === 401 ? 'AUTHENTICATION_REQUIRED' : 'FORBIDDEN', 'Không được phép', r.status); if (r.status === 404)
    throw new BillingError('UPSTREAM_NOT_FOUND', 'Không tìm thấy đối tượng', 404); check(r.ok, 'UPSTREAM_UNAVAILABLE', 'Service từ chối yêu cầu', 503); try {
    const raw = await r.text();
    check(raw.length <= 262144, 'UPSTREAM_CONTRACT_INVALID');
    return record(record(JSON.parse(raw)).data);
}
catch {
    throw new BillingError('UPSTREAM_CONTRACT_INVALID', 'Dữ liệu service không hợp lệ', 503);
} }
export class HttpIamAdapter implements AuthorizationPort {
    constructor(private readonly origin: string, private readonly secret: string) { }
    async authorize(token: string, permission: Permission): Promise<Actor> { check(token.length <= 8192 && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token), 'AUTHENTICATION_REQUIRED', 'Token không hợp lệ', 401); const r = await request(this.origin + '/internal/s6/billing/authorize', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'X-SHMS-Service-Key': this.secret, 'Content-Type': 'application/json' }, body: JSON.stringify({ permission }) }); check(r.allowed === true && r.contractVersion === 1 && r.permission === permission, 'IAM_CONTRACT_INVALID', 'Quyết định IAM không hợp lệ', 503); return { accountId: id(r.accountId), staffId: id(r.staffId), facilityId: id(r.facilityId), permission }; }
}
export class HttpAccessDirectoryAdapter implements AccessDirectoryPort {
    constructor(private readonly origin: string) { }
    async service(token: string, serviceId: string): Promise<ServiceRef> { const r = await request(this.origin + '/access/catalog/services/' + id(serviceId), { headers: { Authorization: 'Bearer ' + token } }); return { id: id(r.id), facilityId: id(r.facilityId), name: text(r.name), status: text(r.status), serviceType: text(r.serviceType) }; }
    async visit(token: string, visitId: string): Promise<VisitRef> { const r = await request(this.origin + '/access/reception/visits/' + id(visitId), { headers: { Authorization: 'Bearer ' + token } }); return { id: id(r.id), facilityId: id(r.facilityId), patientId: id(r.patientId), serviceId: id(r.serviceId), status: text(r.status), mode: text(r.mode), checkedInAt: instant(record(r.reception).checkedInAt), description: text(record(r.serviceSnapshot).name) }; }
}
