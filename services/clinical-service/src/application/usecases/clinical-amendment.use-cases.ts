import type { ClinicalContextPort } from '../ports/clinical-context.port.js';
import type { ClinicalAmendmentRepository } from '../ports/clinical-amendment.repository.js';
import {
  parseAmendClinicalRecord,
  parseClinicalVersions,
} from '../validation/clinical-amendment-input.js';
import { object, id } from '../validation/clinical-input.js';
export class ClinicalAmendmentUseCases {
  constructor(
    private readonly contexts: ClinicalContextPort,
    private readonly amendments: ClinicalAmendmentRepository,
  ) {}
  async amend(
    token: string,
    visitId: unknown,
    body: unknown,
    query: unknown,
    key: unknown,
    correlationId: string,
  ) {
    object(query, []);
    const command = parseAmendClinicalRecord(body, key);
    const context = await this.contexts.resolve(token, id(visitId), 'AMEND');
    return this.amendments.amend(context, command, correlationId);
  }
  async versions(token: string, visitId: unknown, query: unknown, correlationId: string) {
    const page = parseClinicalVersions(query);
    const context = await this.contexts.resolve(token, id(visitId), 'READ');
    return this.amendments.versions(context, page, correlationId);
  }
  async version(
    token: string,
    visitId: unknown,
    versionId: unknown,
    query: unknown,
    correlationId: string,
  ) {
    object(query, []);
    const selected = id(versionId);
    const context = await this.contexts.resolve(token, id(visitId), 'READ');
    return this.amendments.version(context, selected, correlationId);
  }
}
