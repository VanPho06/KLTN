import type { ClinicalDiagnosis } from '../../domain/clinical-diagnosis.js';
import type {
  SaveClinicalDraftCommand,
  SaveClinicalDraftResult,
  DraftHistoryQuery,
  DraftHistoryItem,
} from './clinical-draft.types.js';
import type { DraftContent, RecordStatus } from '../../domain/clinical-record.js';
import type { ClinicalContext } from './clinical-context.port.js';
export interface ClinicalRecordView {
  /** GET mới luôn có; receipt lưu nháp cũ có thể không có. */
  draftDiagnoses?: ClinicalDiagnosis[];
  id: string;
  facilityId: string;
  visitId: string;
  patientId: string;
  draftContent: DraftContent;
  status: RecordStatus;
  latestSignedVersionId: string | null;
  signedAt: string | null;
  signedBy: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export interface OpenClinicalRecordResult {
  record: ClinicalRecordView;
  created: boolean;
}
export interface ClinicalRecordRepository {
  saveDraft(
    context: ClinicalContext,
    command: SaveClinicalDraftCommand,
    correlationId: string,
  ): Promise<SaveClinicalDraftResult>;
  draftHistory(
    context: ClinicalContext,
    query: DraftHistoryQuery,
  ): Promise<{ items: DraftHistoryItem[]; hasMore: boolean }>;
  open(context: ClinicalContext, correlationId: string): Promise<OpenClinicalRecordResult>;
  find(context: ClinicalContext): Promise<ClinicalRecordView | null>;
}
