import type { ClinicalContext } from './clinical-context.port.js';
export interface PrescriptionRevokeCommand {
  expectedRecordVersion: number;
  expectedVisitVersion: number;
  expectedPrescriptionVersion: number;
  reason: string;
  confirmed: true;
  idempotencyKey: string;
}
export interface PrescriptionRevokeSummary {
  operationId: string;
  prescriptionId: string;
  prescriptionNo: string;
  status: 'REVOKED';
  prescriptionVersion: number;
  clinicalRecordId: string;
  recordVersion: number;
  visitId: string;
  visitVersionAtRevoke: number;
  revokedAt: string;
  revokedBy: string;
  reason: string;
  signedContentHash: string;
  revocationContentHash: string;
  demoOnly: boolean;
}
export interface PrescriptionRevokeResult {
  summary: PrescriptionRevokeSummary;
  replayed: boolean;
}
export interface PrescriptionRevokeReadiness {
  policyVersion: 'prescription-revoke-v1';
  canRevoke: boolean;
  blockers: string[];
  prescriptionId: string;
  prescriptionStatus: 'DRAFT' | 'SIGNED' | 'REVOKED';
  prescriptionVersion: number;
  recordVersion: number;
  visitVersion: number;
  demoOnly: boolean;
}
export interface PrescriptionRevocationRepository {
  readiness(c: ClinicalContext, prescriptionId: string): Promise<PrescriptionRevokeReadiness>;
  revoke(
    c: ClinicalContext,
    prescriptionId: string,
    command: PrescriptionRevokeCommand,
    correlationId: string,
  ): Promise<PrescriptionRevokeResult>;
}
