import type { ClinicalContext } from './clinical-context.port.js';
import type {
  PrescriptionDraftView,
  PrescriptionItemView,
} from './prescription-draft.repository.js';
import type { PrescribingDrug } from './prescribing-drug-catalog.port.js';
import type { AlertReview, PatientAlertView } from './patient-alert.repository.js';
import type { ClinicalDiagnosis } from '../../domain/clinical-diagnosis.js';
export interface PrescriptionSignatureView {
  schemaVersion: 1 | 2;
  recordVersionAtSign: number;
  visitVersionAtSign: number;
  actorAccountId: string;
  patientSnapshot: { patientCode: string; fullName: string };
  diagnoses: ClinicalDiagnosis[];
  alertRevision: number;
  alertSnapshot: PatientAlertView[];
  contentHash: string;
}
export interface SignedPrescriptionView
  extends Omit<PrescriptionDraftView, 'status' | 'signedAt' | 'signedBy'> {
  status: 'SIGNED';
  signedAt: string;
  signedBy: string;
  signature: PrescriptionSignatureView;
}
export interface RevokedPrescriptionView
  extends Omit<SignedPrescriptionView, 'status' | 'revokedAt' | 'revokeReason'> {
  status: 'REVOKED';
  revokedAt: string;
  revokeReason: string;
  revocation: {
    schemaVersion: 1;
    operationId: string;
    actorAccountId: string;
    actorStaffId: string;
    recordVersionAtRevoke: number;
    visitVersionAtRevoke: number;
    signedPrescriptionVersion: number;
    contentHash: string;
  };
}
export type PrescriptionView =
  | PrescriptionDraftView
  | SignedPrescriptionView
  | RevokedPrescriptionView;
export interface PrescriptionSignCommand {
  expectedRecordVersion: number;
  expectedVisitVersion: number;
  expectedPrescriptionVersion: number;
  expectedAlertRevision: number;
  confirmed: true;
  idempotencyKey: string;
}
export interface PrescriptionSignSummary {
  operationId: string;
  prescriptionId: string;
  prescriptionNo: string;
  prescriptionVersion: number;
  clinicalRecordId: string;
  recordVersion: number;
  visitId: string;
  visitVersionAtSign: number;
  signedAt: string;
  signedBy: string;
  contentHash: string;
  demoOnly: boolean;
}
export interface PrescriptionSignResult {
  summary: PrescriptionSignSummary;
  replayed: boolean;
}
export interface PrescriptionSignReadiness {
  policyVersion: 'prescription-sign-v1';
  canSign: boolean;
  blockers: string[];
  missingFields: string[];
  recordVersion: number;
  visitVersion: number;
  prescriptionVersion: number;
  prescriptionId: string;
  items: PrescriptionItemView[];
  diagnoses: ClinicalDiagnosis[];
  alertReview: AlertReview;
  demoOnly: boolean;
}
export interface PrescriptionSigningRepository {
  read(c: ClinicalContext, prescriptionId: string): Promise<PrescriptionView>;
  list(
    c: ClinicalContext,
  ): Promise<{ recordVersion: number; visitVersion: number; prescriptions: PrescriptionView[] }>;
  readiness(c: ClinicalContext, prescriptionId: string): Promise<PrescriptionSignReadiness>;
  replay(
    c: ClinicalContext,
    prescriptionId: string,
    command: PrescriptionSignCommand,
  ): Promise<PrescriptionSignResult | null>;
  sign(
    c: ClinicalContext,
    prescriptionId: string,
    command: PrescriptionSignCommand,
    drugs: readonly PrescribingDrug[],
    correlationId: string,
  ): Promise<PrescriptionSignResult>;
}
