import type { DiagnosticPriceCheck } from '../ports/diagnostic-price-check.port.js';
import type { ClinicalContextPort } from '../ports/clinical-context.port.js';
import type { DiagnosticCatalogPort } from '../ports/diagnostic-catalog.port.js';
import type { DiagnosticIssueRepository } from '../ports/diagnostic-issue.repository.js';
import { id, object } from '../validation/clinical-input.js';
import { ClinicalError } from '../errors/clinical.error.js';
import { parseDiagnosticIssue } from '../validation/diagnostic-issue-input.js';
import { parseDiagnosticHistory } from '../validation/diagnostic-draft-input.js';
export class DiagnosticIssueUseCases {
  constructor(
    private readonly contexts: ClinicalContextPort,
    private readonly repository: DiagnosticIssueRepository,
    private readonly catalog: DiagnosticCatalogPort,
    private readonly prices?: DiagnosticPriceCheck,
  ) {}
  async issue(
    token: string,
    visitId: unknown,
    body: unknown,
    query: unknown,
    key: unknown,
    correlationId: string,
  ) {
    object(query, []);
    const x = parseDiagnosticIssue(body, key),
      c = await this.contexts.resolve(token, id(visitId), 'DIAGNOSTIC_ISSUE');
    const previous = await this.repository.replay(c, x);
    if (previous) return previous;
    const draft = await this.repository.draftForIssue(c, x);
    const services = await this.catalog.resolve(
      token,
      c,
      draft.items.map((i) => i.serviceId),
      'DIAGNOSTIC_ISSUE',
    );
    // Check routine items only; urgent care must not be blocked at issue by price configuration.
    // This does NOT grant a payment exemption or authorize S4 to begin an unpaid service.
    if (this.prices) await this.prices.check(c.actor.facilityId, draft.items.filter(i=>i.priority !== 'URGENT').map(i=>i.serviceId));
    return this.repository.issue(c, x, services, correlationId);
  }
  async cancel(token:string,visitId:unknown,orderId:unknown,itemId:unknown,raw:unknown,query:unknown){
    object(query,[]);const b=object(raw,['reason']);
    if(typeof itemId!=='string'||!itemId.length||itemId.length>80||/[\u0000-\u001f\u007f]/.test(itemId))throw new ClinicalError('INVALID_INPUT','ID dịch vụ không hợp lệ');
    const c=await this.contexts.resolve(token,id(visitId),'DIAGNOSTIC_CANCEL');
    if(!this.repository.cancel)throw new ClinicalError('CLINICAL_UNAVAILABLE','Hủy CLS chưa được cấu hình');
    return this.repository.cancel(c,id(orderId),itemId,b.reason);
  }
  async detail(token: string, visitId: unknown, orderId: unknown, query: unknown) {
    object(query, []);
    const oid = id(orderId),
      c = await this.contexts.resolve(token, id(visitId), 'DIAGNOSTIC_READ');
    return this.repository.detail(c, oid);
  }
  async list(token: string, visitId: unknown, query: unknown) {
    const q = parseDiagnosticHistory(query),
      c = await this.contexts.resolve(token, id(visitId), 'DIAGNOSTIC_READ');
    return { ...(await this.repository.list(c, q)), page: q.page, limit: q.limit };
  }
}
// SHMS Billing Workspace B patch: v1
