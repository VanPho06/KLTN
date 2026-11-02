import type { ClinicalContextPort } from '../ports/clinical-context.port.js';
import type { DiagnosticCatalogPort } from '../ports/diagnostic-catalog.port.js';
import type { DiagnosticDraftRepository } from '../ports/diagnostic-draft.repository.js';
import { id, object } from '../validation/clinical-input.js';
import {
  parseDiagnosticDraft,
  parseDiagnosticSearch,
  parseDiagnosticHistory,
} from '../validation/diagnostic-draft-input.js';
export class DiagnosticDraftUseCases {
  constructor(
    private readonly contexts: ClinicalContextPort,
    private readonly drafts: DiagnosticDraftRepository,
    private readonly catalog: DiagnosticCatalogPort,
  ) {}
  async services(token: string, visitId: unknown, query: unknown) {
    const q = parseDiagnosticSearch(query),
      c = await this.contexts.resolve(token, id(visitId), 'DIAGNOSTIC_READ');
    return { facilityId: c.actor.facilityId, ...(await this.catalog.search(token, c, q)) };
  }
  async read(token: string, visitId: unknown, query: unknown) {
    object(query, []);
    return this.drafts.read(await this.contexts.resolve(token, id(visitId), 'DIAGNOSTIC_READ'));
  }
  async save(
    token: string,
    visitId: unknown,
    body: unknown,
    query: unknown,
    key: unknown,
    correlationId: string,
  ) {
    object(query, []);
    const x = parseDiagnosticDraft(body, key),
      c = await this.contexts.resolve(token, id(visitId), 'DIAGNOSTIC_WRITE');
    const previous = await this.drafts.replay(c, x);
    if (previous) return previous;
    // Cross-service calls stay outside S3's transaction. Retry and clearing do not need the catalogue.
    const services = x.items.length
      ? await this.catalog.resolve(
          token,
          c,
          x.items.map((i) => i.serviceId),
        )
      : [];
    return this.drafts.save(c, x, services, correlationId);
  }
  async history(token: string, visitId: unknown, query: unknown) {
    const q = parseDiagnosticHistory(query),
      c = await this.contexts.resolve(token, id(visitId), 'DIAGNOSTIC_READ');
    return { ...(await this.drafts.history(c, q)), page: q.page, limit: q.limit };
  }
}
