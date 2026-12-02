import type { HistoricalAlertOverlay } from '../../domain/clinical-amendment-corrections.js';
import type { ClinicalDiagnosis } from '../../domain/clinical-diagnosis.js';
import type { AlertReview, PatientAlertView } from './patient-alert.repository.js';
import type { ObservationView } from './clinical-observation.repository.js';
import type { DraftContent } from '../../domain/clinical-record.js';
import type { ClinicalContext } from './clinical-context.port.js';

export interface SignClinicalRecordCommand {
  expectedVersion: number;
  expectedVisitVersion: number;
  confirmed: true;
  expectedAlertRevision?: number;
  idempotencyKey: string;
}

export interface ClinicalSignSummary {
  operationId: string;
  clinicalRecordId: string;
  visitId: string;
  patientId: string;
  signedVersionId: string;
  versionNumber: number;
  recordVersion: number;
  visitVersionAtSign: number;
  signedBy: string;
  signedAt: string;
  eventId: string;
}

export interface SignClinicalRecordResult {
  summary: ClinicalSignSummary;
  replayed: boolean;
}

export interface SignedClinicalVersionView {
  id: string;
  facilityId: string;
  clinicalRecordId: string;
  visitId: string;
  patientId: string;
  versionNumber: number;
  contentSnapshot: DraftContent;
  diagnoses: ClinicalDiagnosis[];
  snapshotSchemaVersion: 1 | 2 | 3 | 4;
  alertRevision: number | null;
  alertSnapshot: PatientAlertView[] | null;
  historicalAlertOverlay?: HistoricalAlertOverlay[];
  observationSnapshot: ObservationView[] | null;
  signedBy: string;
  signedAt: string;
  createdAt: string;
  amendmentOfVersionId: string | null;
  amendmentReason: string | null;
  contentHash: string;
}

export interface ClinicalSigningRepository {
  previewDiagnostics(
    context: ClinicalContext,
    recordId: string,
  ): Promise<import('./diagnostic-draft.repository.js').DiagnosticDraftReview>;
  previewPrescription(
    context: ClinicalContext,
    recordId: string,
  ): Promise<import('./prescription-draft.repository.js').PendingPrescriptionReview>;
  previewAlerts(context: ClinicalContext): Promise<AlertReview>;
  sign(
    context: ClinicalContext,
    command: SignClinicalRecordCommand,
    correlationId: string,
  ): Promise<SignClinicalRecordResult>;
  findLatestSigned(context: ClinicalContext): Promise<SignedClinicalVersionView>;
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
