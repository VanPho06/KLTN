import type { PrescriptionItemInput } from '../../domain/prescription-draft.js';
import type { PrescribingDrug } from './prescribing-drug-catalog.port.js';
import type { ClinicalContext } from './clinical-context.port.js';
export interface PrescriptionItemView extends PrescriptionItemInput {
  drugSnapshot: Omit<PrescribingDrug, 'id'>;
  doseUnit: string;
  route: string;
  unit: string;
  dispensedQuantity: string;
}
export interface PrescriptionReplacementView {
  schemaVersion: 1;
  sourcePrescriptionId: string;
  sourcePrescriptionVersion: number;
  sourceRevocationHash: string;
  operationId: string;
  actorAccountId: string;
  actorStaffId: string;
  recordVersionAtCreate: number;
  visitVersionAtCreate: number;
  reason: string;
}
export interface PrescriptionDraftView {
  replacement?: PrescriptionReplacementView;
  id: string;
  prescriptionNo: string;
  facilityId: string;
  visitId: string;
  clinicalRecordId: string;
  patientId: string;
  doctorId: string;
  status: 'DRAFT';
  version: number;
  demoOnly: boolean;
  items: PrescriptionItemView[];
  createdAt: string;
  updatedAt: string;
  signedAt: null;
  signedBy: null;
  validUntil: null;
  revokedAt: null;
  revokeReason: null;
}
export interface SavePrescriptionDraftCommand {
  expectedRecordVersion: number;
  expectedVisitVersion: number;
  expectedPrescriptionVersion: number | null;
  items: PrescriptionItemInput[];
  reason: string;
  idempotencyKey: string;
}
export interface PrescriptionDraftRead {
  revokedPrescriptionId: string | null;
  signedPrescriptionId: string | null;
  recordVersion: number;
  visitVersion: number;
  prescription: PrescriptionDraftView | null;
  canEdit: boolean;
}
export interface PrescriptionDraftSummary {
  operationId: string;
  recordVersion: number;
  visitVersionAtSave: number;
  prescription: PrescriptionDraftView;
  created: boolean;
}
export interface PrescriptionDraftResult {
  summary: PrescriptionDraftSummary;
  replayed: boolean;
}
export interface PrescriptionDraftHistoryQuery {
  page: number;
  limit: number;
}
export interface PrescriptionDraftHistoryItem {
  operationId: string;
  prescriptionId: string;
  beforeVersion: number | null;
  afterVersion: number;
  recordVersion: number;
  itemCount: number;
  reason: string;
  actorAccountId: string;
  actorStaffId: string;
  occurredAt: string;
}
export interface PendingPrescriptionReview {
  revokedPrescriptionId?: string | null;
  signedPrescriptionId?: string | null;
  hasPendingDraft: boolean;
  prescriptionId: string | null;
  prescriptionVersion: number | null;
  itemCount: number;
}
export interface PrescriptionDraftRepository {
  read(c: ClinicalContext): Promise<PrescriptionDraftRead>;
  replay(
    c: ClinicalContext,
    command: SavePrescriptionDraftCommand,
  ): Promise<PrescriptionDraftResult | null>;
  save(
    c: ClinicalContext,
    command: SavePrescriptionDraftCommand,
    drugs: readonly PrescribingDrug[],
    correlationId: string,
  ): Promise<PrescriptionDraftResult>;
  history(
    c: ClinicalContext,
    q: PrescriptionDraftHistoryQuery,
  ): Promise<{ items: PrescriptionDraftHistoryItem[]; hasMore: boolean }>;
}
