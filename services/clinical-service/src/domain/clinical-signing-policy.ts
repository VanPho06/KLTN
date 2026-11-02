import { storedDiagnoses, type ClinicalDiagnosis } from './clinical-diagnosis.js';
import type { DraftContent, RecordStatus } from './clinical-record.js';

export const CLINICAL_SIGN_POLICY_VERSION = 'clinical-sign-v7-diagnostic-orders';
export const REQUIRED_SIGN_FIELDS = [
  'chiefComplaint',
  'history',
  'examination',
  'assessment',
  'plan',
] as const;

export interface SignReadiness {
  policyVersion: string;
  canSign: boolean;
  recordVersion: number;
  visitVersion: number;
  missingFields: string[];
  blockers: string[];
}

// These are data-completeness rules for S3.3, not a medical assessment.
export function evaluateSignReadiness(
  record: {
    status: RecordStatus;
    version: number;
    draftContent: DraftContent;
    draftDiagnoses?: ClinicalDiagnosis[];
  },
  visit: { status: string; version: number },
  prescriptionReview?: { hasPendingDraft: boolean },
  diagnosticReview?: { hasPendingDraft: boolean; pendingOrderCount?: number },
): SignReadiness {
  const missingFields = REQUIRED_SIGN_FIELDS.filter((field) => {
    const value = record.draftContent[field];
    return typeof value !== 'string' || value.trim().length === 0;
  });
  const blockers: string[] = [];
  if (prescriptionReview?.hasPendingDraft) blockers.push('DRAFT_PRESCRIPTION_PENDING');
  if (diagnosticReview?.hasPendingDraft) blockers.push('DIAGNOSTIC_DRAFT_PENDING');
  if ((diagnosticReview?.pendingOrderCount ?? 0) > 0)
    blockers.push('DIAGNOSTIC_ORDERS_PENDING');
  try {
    if (storedDiagnoses(record.draftDiagnoses).length === 0)
      blockers.push('PRIMARY_DIAGNOSIS_REQUIRED');
  } catch {
    blockers.push('DIAGNOSES_INVALID');
  }
  if (visit.status !== 'IN_EXAMINATION') blockers.push('VISIT_NOT_IN_EXAMINATION');
  if (record.status !== 'IN_PROGRESS') blockers.push('RECORD_NOT_IN_PROGRESS');
  if (record.version >= 2147483647) blockers.push('VERSION_LIMIT_REACHED');
  if (missingFields.length) blockers.push('MISSING_REQUIRED_CONTENT');
  return {
    policyVersion: CLINICAL_SIGN_POLICY_VERSION,
    canSign: blockers.length === 0,
    recordVersion: record.version,
    visitVersion: visit.version,
    missingFields,
    blockers,
  };
}
