import type { ClinicalContextPort } from '../ports/clinical-context.port.js';
import type { PrescriptionReplacementRepository } from '../ports/prescription-replacement.repository.js';
import type { PrescribingDrugCatalog } from '../ports/prescribing-drug-catalog.port.js';
import { id, object } from '../validation/clinical-input.js';
import { parsePrescriptionReplace } from '../validation/prescription-replace-input.js';
export class PrescriptionReplacementUseCases {
  constructor(
    private readonly contexts: ClinicalContextPort,
    private readonly repository: PrescriptionReplacementRepository,
    private readonly catalog: PrescribingDrugCatalog,
  ) {}
  async readiness(token: string, visitId: unknown, sourceId: unknown, query: unknown) {
    object(query, []);
    const source = id(sourceId);
    return this.repository.readiness(
      await this.contexts.resolve(token, id(visitId), 'PRESCRIPTION_REPLACE'),
      source,
    );
  }
  async create(
    token: string,
    visitId: unknown,
    sourceId: unknown,
    body: unknown,
    query: unknown,
    key: unknown,
    correlationId: string,
  ) {
    object(query, []);
    const source = id(sourceId),
      command = parsePrescriptionReplace(body, key);
    const c = await this.contexts.resolve(token, id(visitId), 'PRESCRIPTION_REPLACE');
    const previous = await this.repository.replay(c, source, command);
    if (previous) return previous;
    const preview = await this.repository.readiness(c, source);
    // Catalog calls are outside MongoDB transaction; replay does not depend on the catalog.
    const drugs = preview.canReplace
      ? await this.catalog.resolve(
          c.actor.facilityId,
          command.items.map((i) => i.drugId),
        )
      : [];
    return this.repository.create(c, source, command, drugs, correlationId);
  }
}
