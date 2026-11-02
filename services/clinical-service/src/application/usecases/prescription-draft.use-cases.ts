import type { ClinicalContextPort } from '../ports/clinical-context.port.js';
import type { PrescriptionDraftRepository } from '../ports/prescription-draft.repository.js';
import type { PrescribingDrugCatalog } from '../ports/prescribing-drug-catalog.port.js';
import { id, object } from '../validation/clinical-input.js';
import {
  parsePrescriptionDraft,
  parsePrescriptionHistory,
  parseDrugSearch,
} from '../validation/prescription-draft-input.js';
export class PrescriptionDraftUseCases {
  constructor(
    private readonly contexts: ClinicalContextPort,
    private readonly drafts: PrescriptionDraftRepository,
    private readonly catalog: PrescribingDrugCatalog,
  ) {}
  async drugs(token: string, visitId: unknown, query: unknown) {
    const q = parseDrugSearch(query),
      c = await this.contexts.resolve(token, id(visitId), 'PRESCRIPTION_READ');
    return {
      facilityId: c.actor.facilityId,
      items: await this.catalog.search(c.actor.facilityId, q.q, q.limit),
    };
  }
  async read(token: string, visitId: unknown, query: unknown) {
    object(query, []);
    return this.drafts.read(await this.contexts.resolve(token, id(visitId), 'PRESCRIPTION_READ'));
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
    const command = parsePrescriptionDraft(body, key),
      c = await this.contexts.resolve(token, id(visitId), 'PRESCRIPTION_WRITE');
    const replay = await this.drafts.replay(c, command);
    if (replay) return replay;
    // External catalog lookup is outside MongoDB transaction; replays and clearing a draft do not require it.
    const drugs = command.items.length
      ? await this.catalog.resolve(
          c.actor.facilityId,
          command.items.map((i) => i.drugId),
        )
      : [];
    return this.drafts.save(c, command, drugs, correlationId);
  }
  async history(token: string, visitId: unknown, query: unknown) {
    const q = parsePrescriptionHistory(query),
      c = await this.contexts.resolve(token, id(visitId), 'PRESCRIPTION_READ');
    return { ...(await this.drafts.history(c, q)), page: q.page, limit: q.limit };
  }
}
