import type {
  DiagnosticCatalogPort,
  DiagnosticCatalogQuery,
  DiagnosticService,
} from '../../application/ports/diagnostic-catalog.port.js';
import type { ClinicalContext } from '../../application/ports/clinical-context.port.js';
import {
  ClinicalError,
  type ClinicalErrorCode,
} from '../../application/errors/clinical.error.js';
import type { AccessContextConfig } from './http-clinical-context.js';
function obj(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}
async function boundedJson(r: Response): Promise<unknown> {
  if (!r.body || !r.headers.get('content-type')?.includes('application/json'))
    throw new Error('Bad catalog response');
  const reader = r.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 131072) {
        await reader.cancel();
        throw new Error('Catalog response too large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}
const known: Record<string, { status: number; code: ClinicalErrorCode }> = {
  AUTHENTICATION_REQUIRED: { status: 401, code: 'AUTHENTICATION_REQUIRED' },
  INVALID_ACCESS_TOKEN: { status: 401, code: 'INVALID_ACCESS_TOKEN' },
  ACCESS_TOKEN_EXPIRED: { status: 401, code: 'ACCESS_TOKEN_EXPIRED' },
  FORBIDDEN: { status: 403, code: 'FORBIDDEN' },
  VISIT_NOT_FOUND: { status: 404, code: 'VISIT_NOT_FOUND' },
  INVALID_VISIT_STATE: { status: 409, code: 'INVALID_VISIT_STATE' },
  VISIT_DATA_INCONSISTENT: { status: 409, code: 'VISIT_DATA_INCONSISTENT' },
  FACILITY_NOT_AVAILABLE: { status: 409, code: 'FACILITY_NOT_AVAILABLE' },
  IAM_UNAVAILABLE: { status: 503, code: 'IAM_UNAVAILABLE' },
};
export class HttpDiagnosticCatalog implements DiagnosticCatalogPort {
  constructor(private readonly config: AccessContextConfig) {}
  private async request(
    token: string,
    c: ClinicalContext,
    suffix: string,
    query: URLSearchParams,
    max: number,
  ) {
    try {
      const response = await fetch(
        `${this.config.baseUrl}/internal/s3/visits/${encodeURIComponent(c.visit.id)}/diagnostic-services${suffix}?${query}`,
        {
          redirect: 'error',
          signal: AbortSignal.timeout(this.config.timeoutMs),
          headers: {
            Authorization: `Bearer ${token}`,
            'X-SHMS-Service-Key': this.config.sharedKey,
          },
        },
      );
      const body = await boundedJson(response);
      if (response.status !== 200) {
        const e =
          obj(body) && obj(body.error) && typeof body.error.code === 'string'
            ? known[body.error.code]
            : undefined;
        if (e && e.status === response.status)
          throw new ClinicalError(e.code, 'Chưa được phép đọc danh mục CLS theo lượt khám');
        throw new Error('Catalog upstream error');
      }
      if (!obj(body) || !obj(body.data)) throw new Error('Invalid catalog contract');
      const d = body.data;
      if (
        d.contractVersion !== 1 ||
        d.facilityId !== c.actor.facilityId ||
        d.visitId !== c.visit.id ||
        !Array.isArray(d.items) ||
        d.items.length > max ||
        typeof d.visitVersion !== 'number' ||
        !Number.isSafeInteger(d.visitVersion) ||
        d.visitVersion < 0 ||
        d.visitVersion > 2147483647
      )
        throw new Error('Invalid catalog scope');
      if (d.visitVersion !== c.visit.version)
        throw new ClinicalError(
          'VERSION_CONFLICT',
          'Lượt khám đã thay đổi khi đọc danh mục; tải lại',
        );
      const ids = new Set<string>();
      const items: DiagnosticService[] = d.items.map((s: unknown) => {
        if (
          !obj(s) ||
          typeof s.id !== 'string' ||
          !/^[a-f0-9]{24}$/.test(s.id) ||
          ids.has(s.id) ||
          s.facilityId !== c.actor.facilityId ||
          typeof s.serviceCode !== 'string' ||
          !/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(s.serviceCode) ||
          typeof s.name !== 'string' ||
          !s.name.trim() ||
          s.name.length > 200 ||
          /[\u0000-\u001f\u007f]/.test(s.name) ||
          (s.serviceType !== 'LAB' && s.serviceType !== 'IMAGING') ||
          typeof s.version !== 'number' ||
          !Number.isSafeInteger(s.version) ||
          s.version < 0 ||
          s.version > 2147483647
        )
          throw new Error('Invalid catalog item');
        ids.add(s.id);
        return {
          id: s.id,
          facilityId: c.actor.facilityId,
          serviceCode: s.serviceCode,
          name: s.name,
          serviceType: s.serviceType,
          version: s.version,
        };
      });
      return { items, hasMore: d.hasMore };
    } catch (e) {
      if (e instanceof ClinicalError) throw e;
      throw new ClinicalError(
        'DIAGNOSTIC_CATALOG_UNAVAILABLE',
        'Chưa đọc được danh mục CLS từ S2',
      );
    }
  }
  async search(token: string, c: ClinicalContext, q: DiagnosticCatalogQuery) {
    const params = new URLSearchParams({ q: q.q, limit: String(q.limit) });
    if (q.serviceType) params.set('serviceType', q.serviceType);
    const r = await this.request(token, c, '', params, q.limit);
    if (typeof r.hasMore !== 'boolean')
      throw new ClinicalError('DIAGNOSTIC_CATALOG_UNAVAILABLE', 'Sai hợp đồng tìm kiếm CLS');
    if (q.serviceType && r.items.some((s) => s.serviceType !== q.serviceType))
      throw new ClinicalError('DIAGNOSTIC_CATALOG_UNAVAILABLE', 'Sai loại dịch vụ CLS');
    return { items: r.items, hasMore: r.hasMore };
  }
  async resolve(
    token: string,
    c: ClinicalContext,
    ids: readonly string[],
    intent: 'DIAGNOSTIC_WRITE' | 'DIAGNOSTIC_ISSUE' = 'DIAGNOSTIC_WRITE',
  ) {
    const r = await this.request(
      token,
      c,
      '/resolve',
      new URLSearchParams({ ids: ids.join(','), intent }),
      ids.length,
    );
    if (r.items.some((s) => !ids.includes(s.id)))
      throw new ClinicalError(
        'DIAGNOSTIC_CATALOG_UNAVAILABLE',
        'Danh mục trả ID ngoài yêu cầu',
      );
    return r.items;
  }
}
