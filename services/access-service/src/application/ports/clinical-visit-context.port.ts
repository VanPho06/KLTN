import type { CatalogActor } from './catalog-authorization.port.js';
import type { VisitView } from './reception.repository.js';
export type ClinicalIntent =
  | 'NURSING_READ'
  | 'NURSING_WRITE'
  | 'NURSING_DOCTOR_READ'
  | 'DIAGNOSTIC_ISSUE'
  | 'DIAGNOSTIC_CANCEL'
  | 'DIAGNOSTIC_READ'
  | 'DIAGNOSTIC_WRITE'
  | 'PRESCRIPTION_REPLACE'
  | 'PRESCRIPTION_REVOKE'
  | 'PRESCRIPTION_SIGN'
  | 'PRESCRIPTION_READ'
  | 'PRESCRIPTION_WRITE'
  | 'AMEND'
  | 'DIAGNOSIS_READ'
  | 'DIAGNOSIS_WRITE'
  | 'HISTORY_READ'
  | 'OPEN'
  | 'READ'
  | 'SAVE_DRAFT'
  | 'ROOM_WORKFLOW'
  | 'SIGN'
  | 'OBSERVATION_READ'
  | 'OBSERVATION_RECORD'
  | 'OBSERVATION_CORRECT'
  | 'OBSERVATION_VOID'
  | 'ALERT_READ'
  | 'ALERT_CREATE'
  | 'ALERT_UPDATE'
  | 'ALERT_VERIFY'
  | 'ALERT_RESOLVE'
  | 'ALERT_VOID';
export type ClinicalPermission =
  | 'cln.nursing.read'
  | 'cln.nursing.write'
  | 'cln.nursing.review'
  | 'cln.diagnostic.issue'
  | 'cln.diagnostic.cancel'
  | 'cln.diagnostic.read'
  | 'cln.diagnostic.write-draft'
  | 'cln.prescription.replace'
  | 'cln.prescription.revoke'
  | 'cln.prescription.sign'
  | 'cln.prescription.read'
  | 'cln.prescription.write-draft'
  | 'cln.record.amend'
  | 'cln.diagnosis.read'
  | 'cln.diagnosis.write'
  | 'cln.history.read'
  | 'cln.record.open'
  | 'cln.record.read'
  | 'cln.record.update-draft'
  | 'cln.record.sign'
  | 'cln.observation.read'
  | 'cln.observation.record'
  | 'cln.observation.correct'
  | 'cln.observation.void'
  | 'cln.alert.read'
  | 'cln.alert.create'
  | 'cln.alert.update'
  | 'cln.alert.verify'
  | 'cln.alert.resolve'
  | 'cln.alert.void';
  export type ClinicalActor = CatalogActor & {
  jobType: 'DOCTOR' | 'NURSE';
};
export interface ClinicalAuthorizationPort {
  authorize(token: string, permission: ClinicalPermission): Promise<ClinicalActor>;
}
export interface ClinicalVisitReader {
  findById(facilityId: string, id: string): Promise<VisitView | null>;
}
// SHMS Clinical Pause Resume patch: v1
