import type { PrescriptionSigningRepository } from './prescription-signing.repository.js';

// Reuse the existing reader: it checks scope, the replacement chain and saved hashes.
export type PrescriptionPrintReader = Pick<PrescriptionSigningRepository, 'read'>;

export interface PrescriptionPrintData {
  templateVersion: 'prescription-print-v1';
  documentType: 'PRESCRIPTION_INTERNAL_COPY';
  notForDispensing: true;
  generatedAt: string;
  timeZone: string;
  prescriptionId: string;
  prescriptionNo: string;
  status: 'SIGNED' | 'REVOKED';
  version: number;
  demoOnly: boolean;
  facilityId: string;
  visitId: string;
  clinicalRecordId: string;
  patient: { patientCode: string; fullName: string };
  diagnoses: { code: string | null; text: string; type: 'PRIMARY' | 'SECONDARY' }[];
  items: {
    lineNumber: number;
    drugCode: string;
    displayName: string;
    strength: string;
    dosageForm: string;
    route: string;
    unit: string;
    dose: string;
    doseUnit: string;
    frequency: string;
    timesOfDay: string[];
    durationDays: number;
    prescribedQuantity: string;
    instruction: string;
  }[];
  signature: {
    schemaVersion: 1 | 2;
    signedAt: string;
    signedBy: string;
    contentHash: string;
  };
  replacement: { sourcePrescriptionId: string; reason: string } | null;
  revocation: { revokedAt: string; reason: string } | null;
}
