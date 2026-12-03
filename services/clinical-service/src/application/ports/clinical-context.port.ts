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
export interface ClinicalActor {
  accountId: string;
  staffId: string;
  facilityId: string;
}
export interface ClinicalVisit {
  id: string;
  facilityId: string;
  patientId: string;
  visitCode: string;
  doctorId: string;
  roomId: string;
  mode: 'IN_PERSON';
  status: string;
  version: number;
  serviceDate: string;
  timeZone: string;
  patientSnapshot: { patientCode: string; fullName: string };
}
export interface ClinicalContext {
  actor: ClinicalActor;
  visit: ClinicalVisit;
}
export interface ClinicalContextPort {
  resolve(token: string, visitId: string, intent: ClinicalIntent): Promise<ClinicalContext>;
}
// SHMS Clinical Pause Resume patch: v1
