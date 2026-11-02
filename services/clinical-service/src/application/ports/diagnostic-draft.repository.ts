import type { ClinicalContext } from './clinical-context.port.js';
import type { DiagnosticItemInput } from '../../domain/diagnostic-order-draft.js';
import type { DiagnosticService } from './diagnostic-catalog.port.js';
export interface DiagnosticItemView
  extends Omit<DiagnosticItemInput, 'expectedCatalogVersion'> {
  serviceSnapshot: {
    serviceCode: string;
    name: string;
    serviceType: 'LAB' | 'IMAGING';
    version: number;
    source: 'S2';
  };
}
export interface DiagnosticDraftView {
  id: string;
  facilityId: string;
  visitId: string;
  patientId: string;
  clinicalRecordId: string;
  doctorId: string;
  status: 'DRAFT';
  version: number;
  items: DiagnosticItemView[];
  createdAt: string;
  updatedAt: string;
}
export interface SaveDiagnosticDraftCommand {
  expectedRecordVersion: number;
  expectedVisitVersion: number;
  expectedDraftVersion: number | null;
  items: DiagnosticItemInput[];
  reason: string;
  idempotencyKey: string;
}
export interface DiagnosticDraftSummary {
  operationId: string;
  recordVersion: number;
  visitVersionAtSave: number;
  draftAtSave: DiagnosticDraftView;
  created: boolean;
}
export interface DiagnosticDraftResult {
  summary: DiagnosticDraftSummary;
  replayed: boolean;
}
export interface DiagnosticDraftRead {
  recordVersion: number;
  visitVersion: number;
  draft: DiagnosticDraftView | null;
  canEdit: boolean;
}
export interface DiagnosticDraftReview {
  pendingOrderCount: number;
  hasPendingDraft: boolean;
  draftId: string | null;
  draftVersion: number | null;
  itemCount: number;
}
export interface DiagnosticDraftHistoryItem {
  operationId: string;
  draftId: string;
  beforeVersion: number | null;
  afterVersion: number;
  recordVersion: number;
  itemCount: number;
  reason: string;
  actorStaffId: string;
  occurredAt: string;
}
export interface DiagnosticDraftRepository {
  read(c: ClinicalContext): Promise<DiagnosticDraftRead>;
  replay(
    c: ClinicalContext,
    x: SaveDiagnosticDraftCommand,
  ): Promise<DiagnosticDraftResult | null>;
  save(
    c: ClinicalContext,
    x: SaveDiagnosticDraftCommand,
    services: readonly DiagnosticService[],
    correlationId: string,
  ): Promise<DiagnosticDraftResult>;
  history(
    c: ClinicalContext,
    query: { page: number; limit: number },
  ): Promise<{ items: DiagnosticDraftHistoryItem[]; hasMore: boolean }>;
}
