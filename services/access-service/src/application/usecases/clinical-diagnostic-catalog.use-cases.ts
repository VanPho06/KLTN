import type {
  ClinicalDiagnosticCatalogReader,
  ClinicalDiagnosticQuery,
} from '../ports/clinical-diagnostic-catalog.port.js';
import type { ClinicalVisitContextUseCase } from './clinical-visit-context.use-case.js';
import { CatalogError } from '../errors/catalog.error.js';
function queryObject(q: unknown, keys: readonly string[]) {
  if (
    !q ||
    typeof q !== 'object' ||
    Array.isArray(q) ||
    Object.keys(q).some((k) => !keys.includes(k))
  )
    throw new CatalogError('INVALID_QUERY', 'Query danh mục CLS không hợp lệ');
  return q as Record<string, unknown>;
}
export class ClinicalDiagnosticCatalogUseCases {
  constructor(
    private readonly contexts: Pick<ClinicalVisitContextUseCase, 'execute'>,
    private readonly catalog: ClinicalDiagnosticCatalogReader,
  ) {}
  async search(token: string, visitId: unknown, query: unknown) {
    const q = queryObject(query, ['q', 'limit', 'serviceType']);
    if (
      q.q !== undefined &&
      (typeof q.q !== 'string' || q.q.trim().length > 100 || /[\u0000-\u001f\u007f]/.test(q.q))
    )
      throw new CatalogError('INVALID_QUERY', 'q không hợp lệ');
    if (q.serviceType !== undefined && q.serviceType !== 'LAB' && q.serviceType !== 'IMAGING')
      throw new CatalogError('INVALID_QUERY', 'Chỉ hỗ trợ LAB hoặc IMAGING');
    if (
      q.limit !== undefined &&
      (typeof q.limit !== 'string' || !/^([1-9]\d*)$/.test(q.limit) || Number(q.limit) > 50)
    )
      throw new CatalogError('INVALID_QUERY', 'limit phải là 1–50');
    const x: ClinicalDiagnosticQuery = {
      q: typeof q.q === 'string' ? q.q.trim() : '',
      limit: q.limit === undefined ? 20 : Number(q.limit),
      ...(q.serviceType ? { serviceType: q.serviceType } : {}),
    };
    const c = await this.contexts.execute(token, visitId, 'DIAGNOSTIC_READ');
    return {
      contractVersion: 1,
      facilityId: c.actor.facilityId,
      visitId: c.visit.id,
      visitVersion: c.visit.version,
      ...(await this.catalog.search(c.actor.facilityId, x)),
    };
  }
  async resolve(token: string, visitId: unknown, query: unknown) {
    const q = queryObject(query, ['ids', 'intent']);
    if (
      q.intent !== undefined &&
      q.intent !== 'DIAGNOSTIC_WRITE' &&
      q.intent !== 'DIAGNOSTIC_ISSUE'
    )
      throw new CatalogError('INVALID_QUERY', 'Intent resolve CLS không hợp lệ');
    if (typeof q.ids !== 'string' || q.ids.length > 1249)
      throw new CatalogError('INVALID_QUERY', 'Cần 1–50 ID dịch vụ');
    const ids = q.ids.split(',').map((v) => v.toLowerCase());
    if (
      !ids.length ||
      ids.length > 50 ||
      ids.some((id) => !/^[a-f0-9]{24}$/.test(id)) ||
      new Set(ids).size !== ids.length
    )
      throw new CatalogError('INVALID_QUERY', 'ID không hợp lệ hoặc bị trùng');
    const c = await this.contexts.execute(
      token,
      visitId,
      q.intent === 'DIAGNOSTIC_ISSUE' ? 'DIAGNOSTIC_ISSUE' : 'DIAGNOSTIC_WRITE',
    );
    return {
      contractVersion: 1,
      facilityId: c.actor.facilityId,
      visitId: c.visit.id,
      visitVersion: c.visit.version,
      items: await this.catalog.resolve(c.actor.facilityId, ids),
    };
  }
}
