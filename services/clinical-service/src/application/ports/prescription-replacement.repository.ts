import type { ClinicalContext } from './clinical-context.port.js';
import type { PrescribingDrug } from './prescribing-drug-catalog.port.js';
import type { PrescriptionItemInput } from '../../domain/prescription-draft.js';
export interface PrescriptionReplaceCommand {
  expectedRecordVersion: number;
  expectedVisitVersion: number;
  expectedPrescriptionVersion: number;
  items: PrescriptionItemInput[];
  reason: string;
  confirmed: true;
  idempotencyKey: string;
}
export interface PrescriptionReplaceSummary {
  operationId: string;
  prescriptionId: string;
  prescriptionNo: string;
  sourcePrescriptionId: string;
  sourcePrescriptionVersion: number;
  sourceRevocationHash: string;
  statusAtCreate: 'DRAFT';
  prescriptionVersionAtCreate: 0;
  clinicalRecordId: string;
  recordVersion: number;
  visitId: string;
  visitVersionAtCreate: number;
  createdAt: string;
  createdBy: string;
  reason: string;
}
export interface PrescriptionReplaceResult {
  summary: PrescriptionReplaceSummary;
  replayed: boolean;
}
export interface PrescriptionReplaceReadiness {
  policyVersion: 'prescription-replace-v1';
  canReplace: boolean;
  blockers: string[];
  sourcePrescriptionId: string;
  sourcePrescriptionStatus: 'DRAFT' | 'SIGNED' | 'REVOKED';
  sourcePrescriptionVersion: number;
  replacementPrescriptionId: string | null;
  recordVersion: number;
  visitVersion: number;
  chainLength: number;
  maxPrescriptionsPerVisit: number;
}
export interface PrescriptionReplacementRepository {
  readiness(c: ClinicalContext, sourceId: string): Promise<PrescriptionReplaceReadiness>;
  replay(
    c: ClinicalContext,
    sourceId: string,
    command: PrescriptionReplaceCommand,
  ): Promise<PrescriptionReplaceResult | null>;
  create(
    c: ClinicalContext,
    sourceId: string,
    command: PrescriptionReplaceCommand,
    drugs: readonly PrescribingDrug[],
    correlationId: string,
  ): Promise<PrescriptionReplaceResult>;
}
