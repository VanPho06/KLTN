import type { ClinicalContextPort } from '../ports/clinical-context.port.js';
import type { PrescribingDrugCatalog } from '../ports/prescribing-drug-catalog.port.js';
import type { PrescriptionSigningRepository } from '../ports/prescription-signing.repository.js';
import { object, id } from '../validation/clinical-input.js';
import { parsePrescriptionSign } from '../validation/prescription-sign-input.js';
import { comparePrescriptionCatalog } from '../validation/prescription-catalog.js';
export class PrescriptionSigningUseCases {
  constructor(
    private readonly contexts: ClinicalContextPort,
    private readonly repository: PrescriptionSigningRepository,
    private readonly catalog: PrescribingDrugCatalog,
  ) {}
  async list(token: string, visitId: unknown, query: unknown) {
    object(query, []);
    return this.repository.list(
      await this.contexts.resolve(token, id(visitId), 'PRESCRIPTION_READ'),
    );
  }
  async read(token: string, visitId: unknown, prescriptionId: unknown, query: unknown) {
    object(query, []);
    const rxId = id(prescriptionId);
    return this.repository.read(
      await this.contexts.resolve(token, id(visitId), 'PRESCRIPTION_READ'),
      rxId,
    );
  }
  async readiness(token: string, visitId: unknown, prescriptionId: unknown, query: unknown) {
    object(query, []);
    const rxId = id(prescriptionId),
      c = await this.contexts.resolve(token, id(visitId), 'PRESCRIPTION_SIGN');
    const preview = await this.repository.readiness(c, rxId);
    if (!preview.canSign)
      return {
        ...preview,
        catalogReview: { checked: false, missingDrugIds: [], changedDrugIds: [] },
      };
    const drugs = await this.catalog.resolve(
      c.actor.facilityId,
      preview.items.map((i) => i.drugId),
    );
    const catalogReview = comparePrescriptionCatalog(preview.items, drugs),
      blockers = [...preview.blockers];
    if (catalogReview.missingDrugIds.length) blockers.push('DRUG_NOT_AVAILABLE');
    if (catalogReview.changedDrugIds.length) blockers.push('PRESCRIPTION_CATALOG_CHANGED');
    return { ...preview, canSign: blockers.length === 0, blockers, catalogReview };
  }
  async sign(
    token: string,
    visitId: unknown,
    prescriptionId: unknown,
    body: unknown,
    query: unknown,
    key: unknown,
    correlationId: string,
  ) {
    object(query, []);
    const rxId = id(prescriptionId),
      command = parsePrescriptionSign(body, key),
      c = await this.contexts.resolve(token, id(visitId), 'PRESCRIPTION_SIGN');
    const previous = await this.repository.replay(c, rxId, command);
    if (previous) return previous;
    // Only a preview. The repository rechecks status and every version inside its transaction.
    const preview = await this.repository.readiness(c, rxId);
    const drugs = preview.canSign
      ? await this.catalog.resolve(
          c.actor.facilityId,
          preview.items.map((i) => i.drugId),
        )
      : [];
    return this.repository.sign(c, rxId, command, drugs, correlationId);
  }
}
