import type { DraftContent } from '../../domain/clinical-record.js';
import type { ClinicalDiagnosis } from '../../domain/clinical-diagnosis.js';
import type { ClinicalContext } from './clinical-context.port.js';
import type { SignedClinicalVersionView } from './clinical-signing.repository.js';
export interface AmendClinicalRecordCommand {
  expectedVersion: number;
  expectedVisitVersion: number;
  expectedSignedVersionId: string;
  contentSnapshot: DraftContent;
  diagnoses: ClinicalDiagnosis[];
  amendmentReason: string;
  confirmed: true;
  idempotencyKey: string;
}
export interface ClinicalAmendmentSummary {
  operationId: string;
  clinicalRecordId: string;
  visitId: string;
  patientId: string;
  facilityId: string;
  previousSignedVersionId: string;
  signedVersionId: string;
  versionNumber: number;
  recordVersion: number;
  visitVersionAtAmendment: number;
  amendedBy: string;
  amendedAt: string;
  amendmentReason: string;
}
export interface ClinicalVersionsQuery {
  page: number;
  limit: number;
}
export interface ClinicalVersionSummary {
  signedVersionId: string;
  versionNumber: number;
  snapshotSchemaVersion: 1 | 2 | 3 | 4;
  signedBy: string;
  signedAt: string;
  amendmentOfVersionId: string | null;
  amendmentReason: string | null;
  contentHash: string;
  isCurrent: boolean;
}
export interface ClinicalVersionsView {
  clinicalRecordId: string;
  visitId: string;
  patientId: string;
  facilityId: string;
  recordVersion: number;
  visitVersion: number;
  latestSignedVersionId: string;
  items: ClinicalVersionSummary[];
  pagination: { page: number; limit: number; hasMore: boolean };
}
export interface ClinicalVersionDetail {
  recordVersion: number;
  visitVersion: number;
  latestSignedVersionId: string;
  isCurrent: boolean;
  signedVersion: SignedClinicalVersionView;
}
export interface ClinicalAmendmentRepository {
  amend(
    context: ClinicalContext,
    command: AmendClinicalRecordCommand,
    correlationId: string,
  ): Promise<{ summary: ClinicalAmendmentSummary; replayed: boolean }>;
  versions(
    context: ClinicalContext,
    query: ClinicalVersionsQuery,
    correlationId: string,
  ): Promise<ClinicalVersionsView>;
  version(
    context: ClinicalContext,
    versionId: string,
    correlationId: string,
  ): Promise<ClinicalVersionDetail>;
}
