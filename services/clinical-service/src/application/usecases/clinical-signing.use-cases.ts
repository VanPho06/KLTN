import { evaluateSignReadiness } from '../../domain/clinical-signing-policy.js';
import type { ClinicalContextPort } from '../ports/clinical-context.port.js';
import type { ClinicalRecordRepository } from '../ports/clinical-record.repository.js';
import type { ClinicalSigningRepository } from '../ports/clinical-signing.repository.js';
import { ClinicalError } from '../errors/clinical.error.js';
import { id, object } from '../validation/clinical-input.js';
import { parseSignClinicalRecord } from '../validation/clinical-sign-input.js';

export class ClinicalSigningUseCases {
  constructor(
    private readonly contexts: ClinicalContextPort,
    private readonly records: Pick<ClinicalRecordRepository, 'find'>,
    private readonly signing: ClinicalSigningRepository,
  ) {}

  async readiness(token: string, visitId: unknown, query: unknown) {
    object(query, []);
    const context = await this.contexts.resolve(token, id(visitId), 'SIGN');
    const record = await this.records.find(context);
    if (!record) throw new ClinicalError('RECORD_NOT_FOUND', 'Chưa mở phiếu khám');
    // A preview, not a lock. The repository rechecks inside the signing transaction.
    const alertReview = await this.signing.previewAlerts(context);
    const prescriptionReview = await this.signing.previewPrescription(context, record.id);
    const diagnosticReview = await this.signing.previewDiagnostics(context, record.id);
    return {
      ...evaluateSignReadiness(record, context.visit, prescriptionReview, diagnosticReview),
      diagnosticReview,
      prescriptionReview,
      diagnosisReview: {
        recordVersion: record.version,
        diagnoses: record.draftDiagnoses ?? [],
      },
      alertReviewRequired: true,
      alertReview,
    };
  }

  async sign(
    token: string,
    visitId: unknown,
    body: unknown,
    query: unknown,
    key: unknown,
    correlationId: string,
  ) {
    object(query, []);
    const command = parseSignClinicalRecord(body, key);
    const context = await this.contexts.resolve(token, id(visitId), 'SIGN');
    // A receipt can be replayed after S2 completes the visit. A NEW signature still requires IN_EXAMINATION.
    return this.signing.sign(context, command, correlationId);
  }

  async latestSigned(token: string, visitId: unknown, query: unknown) {
    object(query, []);
    const context = await this.contexts.resolve(token, id(visitId), 'READ');
    return this.signing.findLatestSigned(context);
  }
}
