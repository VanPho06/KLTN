import type { ClinicalDiagnosis } from '../../domain/clinical-diagnosis.js';
import type { RecordStatus } from '../../domain/clinical-record.js';
import type { ClinicalContext } from './clinical-context.port.js';
export interface SaveDiagnosesCommand {
  expectedVersion: number;
  expectedVisitVersion: number;
  diagnoses: ClinicalDiagnosis[];
  reason: string;
  idempotencyKey: string;
}
export interface DiagnosisView {
  clinicalRecordId: string;
  visitId: string;
  patientId: string;
  facilityId: string;
  recordStatus: RecordStatus;
  recordVersion: number;
  visitVersion: number;
  source: 'DRAFT' | 'SIGNED';
  signedVersionId: string | null;
  diagnoses: ClinicalDiagnosis[];
  canEdit: boolean;
}
export interface DiagnosisSaveSummary {
  operationId: string;
  clinicalRecordId: string;
  visitId: string;
  patientId: string;
  facilityId: string;
  recordVersion: number;
  visitVersionAtSave: number;
  diagnoses: ClinicalDiagnosis[];
}
export interface DiagnosisHistoryQuery {
  page: number;
  limit: number;
}
export interface DiagnosisHistoryItem {
  operationId: string;
  occurredAt: string;
  actorAccountId: string;
  actorStaffId: string;
  beforeVersion: number;
  afterVersion: number;
  reason: string;
  beforeDiagnoses: ClinicalDiagnosis[];
  afterDiagnoses: ClinicalDiagnosis[];
}
export interface ClinicalDiagnosisRepository {
  read(context: ClinicalContext): Promise<DiagnosisView>;
  save(
    context: ClinicalContext,
    command: SaveDiagnosesCommand,
    correlationId: string,
  ): Promise<{ summary: DiagnosisSaveSummary; replayed: boolean }>;
  history(
    context: ClinicalContext,
    query: DiagnosisHistoryQuery,
  ): Promise<{ items: DiagnosisHistoryItem[]; hasMore: boolean }>;
}
