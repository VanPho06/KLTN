import type { ClinicalContextPort } from '../ports/clinical-context.port.js';
import type { PrescriptionRevocationRepository } from '../ports/prescription-revocation.repository.js';
import { id, object } from '../validation/clinical-input.js';
import { parsePrescriptionRevoke } from '../validation/prescription-revoke-input.js';
export class PrescriptionRevocationUseCases {
  constructor(
    private readonly contexts: ClinicalContextPort,
    private readonly repository: PrescriptionRevocationRepository,
  ) {}
  async readiness(token: string, visitId: unknown, prescriptionId: unknown, query: unknown) {
    object(query, []);
    const rxId = id(prescriptionId);
    const c = await this.contexts.resolve(token, id(visitId), 'PRESCRIPTION_REVOKE');
    return this.repository.readiness(c, rxId);
  }
  async revoke(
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
      command = parsePrescriptionRevoke(body, key);
    const c = await this.contexts.resolve(token, id(visitId), 'PRESCRIPTION_REVOKE');
    return this.repository.revoke(c, rxId, command, correlationId);
  }
}
