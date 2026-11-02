import type { ClinicalContext } from './clinical-context.port.js';
import type { SignedClinicalVersionView } from './clinical-signing.repository.js';

export interface HistoryPosition {
  signedAt: string;
  recordId: string;
}
export interface ClinicalHistoryQuery {
  limit: number;
  after: HistoryPosition | null;
}
export interface ClinicalHistoryItem {
  clinicalRecordId: string;
  visitId: string;
  signedVersionId: string;
  versionNumber: number;
  signedAt: string;
  signedBy: string;
  chiefComplaintSummary: string;
  assessmentSummary: string;
  snapshotSchemaVersion: 1 | 2 | 3 | 4;
  observationCount: number | null;
  alertCount: number | null;
}
export interface ClinicalHistoryPage {
  items: ClinicalHistoryItem[];
  nextPosition: HistoryPosition | null;
}
export interface ClinicalHistoryRepository {
  list(
    context: ClinicalContext,
    query: ClinicalHistoryQuery,
    correlationId: string,
  ): Promise<ClinicalHistoryPage>;
  detail(
    context: ClinicalContext,
    recordId: string,
    correlationId: string,
  ): Promise<SignedClinicalVersionView>;
}
