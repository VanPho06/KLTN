import type { CatalogAuthorizationPort, CatalogActor } from '../../application/ports/catalog-authorization.port.js';
import type { S2CatalogPermission } from '../../domain/catalog/catalog-permisstion.js';
import { CatalogError } from '../../application/errors/catalog.error.js';
export interface IamCatalogConfig { baseUrl: string; sharedKey: string; timeoutMs: number; }
function object(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
function id(value: unknown): value is string { return typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value); }
async function readBoundedJson(response: Response): Promise<unknown> {
  if (!response.headers.get('content-type')?.includes('application/json') || !response.body) throw new Error('Unexpected IAM body');
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) { const {done,value} = await reader.read(); if (done) break;
      size += value.byteLength; if (size > 8192) { await reader.cancel(); throw new Error('IAM response too large'); } chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}
export class HttpCatalogAuthorization implements CatalogAuthorizationPort {
  constructor(private readonly config: IamCatalogConfig) {}
  async authorize(rawToken: string, permission: S2CatalogPermission|'vis.reception.overview'|'vis.department.overview'|'vis.nursing.overview', departmentId?:string): Promise<CatalogActor> {
    if ((permission==='vis.department.overview') !== (departmentId!==undefined) || (departmentId!==undefined&&!/^[a-f0-9]{24}$/.test(departmentId))) throw new CatalogError('FORBIDDEN','Sai phạm vi khoa');
    if (!rawToken || rawToken.length > 8192) throw new CatalogError('AUTHENTICATION_REQUIRED', 'Vui lòng đăng nhập');
    try {
      const response = await fetch(`${this.config.baseUrl}/internal/s2/catalog/authorize`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(this.config.timeoutMs),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${rawToken}`, 'X-SHMS-Service-Key': this.config.sharedKey },
        body: JSON.stringify({ permission,...(departmentId===undefined?{}:{departmentId}) }),
      });
      const body = await readBoundedJson(response);
      const code = object(body) && object(body.error) ? body.error.code : undefined;
      if (response.status === 401 && ['AUTHENTICATION_REQUIRED', 'INVALID_ACCESS_TOKEN', 'ACCESS_TOKEN_EXPIRED'].includes(String(code))) {
        throw new CatalogError(code as 'INVALID_ACCESS_TOKEN' | 'ACCESS_TOKEN_EXPIRED' | 'AUTHENTICATION_REQUIRED', 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn');
      }
      if (response.status === 403 && code === 'FORBIDDEN') throw new CatalogError('FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này');
      if (response.status !== 200 || !object(body) || !object(body.data)) throw new Error('IAM authorization unavailable');
      const d = body.data;
      if (d.contractVersion !== 1 || d.allowed !== true || d.permission !== permission || d.departmentId !== departmentId || !id(d.accountId) || !id(d.staffId) || !id(d.facilityId)) throw new Error('Invalid IAM decision');
      return { accountId: d.accountId.toLowerCase(), staffId: d.staffId.toLowerCase(), facilityId: d.facilityId.toLowerCase(), ...(typeof d.jobType === 'string' ? { jobType: d.jobType } : {}) };
    } catch (error: unknown) {
      if (error instanceof CatalogError) throw error;
      // Không tin quyền khi IAM timeout, lỗi hoặc trả body sai; không fallback sang role từ client.
      throw new CatalogError('IAM_UNAVAILABLE', 'Dịch vụ xác thực chưa sẵn sàng');
    }
  }
}
