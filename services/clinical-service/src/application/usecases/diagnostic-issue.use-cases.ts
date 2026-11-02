import type { ClinicalContextPort } from '../ports/clinical-context.port.js';
import type { DiagnosticCatalogPort } from '../ports/diagnostic-catalog.port.js';
import type { DiagnosticIssueRepository } from '../ports/diagnostic-issue.repository.js';
import { id, object } from '../validation/clinical-input.js';
import { parseDiagnosticIssue } from '../validation/diagnostic-issue-input.js';
import { parseDiagnosticHistory } from '../validation/diagnostic-draft-input.js';
export class DiagnosticIssueUseCases {
  constructor(
    private readonly contexts: ClinicalContextPort,
    private readonly repository: DiagnosticIssueRepository,
    private readonly catalog: DiagnosticCatalogPort,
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
    return this.repository.issue(c, x, services, correlationId);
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
