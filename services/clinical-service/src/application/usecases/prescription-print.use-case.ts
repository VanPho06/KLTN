import type { ClinicalContextPort } from '../ports/clinical-context.port.js';
import type {
  PrescriptionPrintData,
  PrescriptionPrintReader,
} from '../ports/prescription-print.port.js';
import { ClinicalError } from '../errors/clinical.error.js';
import { id, object } from '../validation/clinical-input.js';

export class PrescriptionPrintUseCase {
  constructor(
    private readonly contexts: ClinicalContextPort,
    private readonly prescriptions: PrescriptionPrintReader,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async execute(
    token: string,
    visitId: unknown,
    prescriptionId: unknown,
    query: unknown,
  ): Promise<PrescriptionPrintData> {
    object(query, []);
    const rxId = id(prescriptionId);
    // Authorization is checked on every export, including repeated exports.
    const context = await this.contexts.resolve(token, id(visitId), 'PRESCRIPTION_READ');
    const prescription = await this.prescriptions.read(context, rxId);
    if (prescription.status === 'DRAFT') {
      throw new ClinicalError(
        'PRESCRIPTION_NOT_SIGNED',
        'Toa nháp chưa có nội dung đã ký để xuất bản in',
      );
    }

    // Never refresh names/doses from the live drug catalogue or the current patient profile.
    // The repository has already validated the saved signature (and revocation, if present).
    return {
      templateVersion: 'prescription-print-v1',
      documentType: 'PRESCRIPTION_INTERNAL_COPY',
      notForDispensing: true,
      generatedAt: this.clock().toISOString(),
      timeZone: context.visit.timeZone,
      prescriptionId: prescription.id,
      prescriptionNo: prescription.prescriptionNo,
      status: prescription.status,
      version: prescription.version,
      demoOnly: prescription.demoOnly,
      facilityId: prescription.facilityId,
      visitId: prescription.visitId,
      clinicalRecordId: prescription.clinicalRecordId,
      patient: { ...prescription.signature.patientSnapshot },
      diagnoses: prescription.signature.diagnoses.map(({ code, text, type }) => ({
        code,
        text,
        type,
      })),
      items: prescription.items.map((item, index) => ({
        lineNumber: index + 1,
        drugCode: item.drugSnapshot.drugCode,
        displayName: item.drugSnapshot.displayName,
        strength: item.drugSnapshot.strength,
        dosageForm: item.drugSnapshot.dosageForm,
        route: item.route,
        unit: item.unit,
        dose: item.dose,
        doseUnit: item.doseUnit,
        frequency: item.frequency,
        timesOfDay: [...item.timesOfDay],
        durationDays: item.durationDays,
        prescribedQuantity: item.prescribedQuantity,
        instruction: item.instruction,
      })),
      signature: {
        schemaVersion: prescription.signature.schemaVersion,
        signedAt: prescription.signedAt,
        signedBy: prescription.signedBy,
        contentHash: prescription.signature.contentHash,
      },
      replacement: prescription.replacement
        ? {
            sourcePrescriptionId: prescription.replacement.sourcePrescriptionId,
            reason: prescription.replacement.reason,
          }
        : null,
      revocation:
        prescription.status === 'REVOKED'
          ? { revokedAt: prescription.revokedAt, reason: prescription.revokeReason }
          : null,
    };
  }
}
