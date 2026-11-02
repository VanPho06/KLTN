import type { ClinicalContextPort } from '../ports/clinical-context.port.js';
import type { ClinicalDiagnosisRepository } from '../ports/clinical-diagnosis.repository.js';
import { id, object } from '../validation/clinical-input.js';
import {
  parseSaveDiagnoses,
  parseDiagnosisHistory,
} from '../validation/clinical-diagnosis-input.js';
export class ClinicalDiagnosisUseCases {
  constructor(
    private readonly contexts: ClinicalContextPort,
    private readonly diagnoses: ClinicalDiagnosisRepository,
  ) {}
  async read(token: string, visitId: unknown, query: unknown) {
    object(query, []);
    return this.diagnoses.read(await this.contexts.resolve(token, id(visitId), 'DIAGNOSIS_READ'));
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
    const command = parseSaveDiagnoses(body, key);
    const context = await this.contexts.resolve(token, id(visitId), 'DIAGNOSIS_WRITE');
    // A committed receipt can replay after signing/closing. New writes are checked inside the transaction.
    return this.diagnoses.save(context, command, correlationId);
  }
  async history(token: string, visitId: unknown, query: unknown) {
    const parsed = parseDiagnosisHistory(query);
    const context = await this.contexts.resolve(token, id(visitId), 'DIAGNOSIS_READ');
    return {
      ...(await this.diagnoses.history(context, parsed)),
      page: parsed.page,
      limit: parsed.limit,
    };
  }
}
