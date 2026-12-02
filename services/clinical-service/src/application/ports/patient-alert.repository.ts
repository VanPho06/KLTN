import type { AlertContent, AlertStatus } from '../../domain/patient-alert.js';
import type { ClinicalContext } from './clinical-context.port.js';
export interface PatientAlertView extends AlertContent {
  id: string;
  facilityId: string;
  patientId: string;
  sourceVisitId: string | null;
  recordedBy: string;
  verifiedBy: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: AlertStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
}
export interface AlertReview {
  patientId: string;
  facilityId: string;
  revision: number;
  activeAlerts: PatientAlertView[];
}
interface Base {
  expectedVersion: number;
  expectedVisitVersion: number;
  idempotencyKey: string;
  afterCompletion?: true;
}
export type AlertAction = 'CREATE' | 'UPDATE' | 'VERIFY' | 'RESOLVE' | 'VOID';
export type PatientAlertCommand =
  | (Base & { action: 'CREATE'; content: AlertContent })
  | (Base & {
      action: 'UPDATE';
      targetId: string;
      expectedAlertVersion: number;
      content: AlertContent;
      reason: string;
    })
  | (Base & {
      action: 'VERIFY' | 'RESOLVE' | 'VOID';
      targetId: string;
      expectedAlertVersion: number;
      reason: string;
    });
export interface AlertWriteSummary {
  operationId: string;
  visitId: string;
  recordId: string;
  recordVersion: number;
  visitVersionAtWrite: number;
  alertRevision: number;
  alert: PatientAlertView;
}
export interface AlertWriteResult {
  summary: AlertWriteSummary;
  replayed: boolean;
}
export interface AlertListQuery {
  view: 'active' | 'all';
  page: number;
  limit: number;
}
export interface PatientAlertList {
  patientId: string;
  facilityId: string;
  alertRevision: number;
  view: 'active' | 'all';
  page: number;
  limit: number;
  hasMore: boolean;
  items: PatientAlertView[];
}
export interface AlertHistoryView {
  id: string;
  alertId: string;
  version: number;
  action: AlertAction;
  reason: string | null;
  actorAccountId: string;
  actorStaffId: string;
  performedInVisitId: string;
  createdAt: string;
  snapshot: PatientAlertView;
}
export interface PatientAlertHistory {
  alertId: string;
  currentVersion: number;
  page: number;
  limit: number;
  hasMore: boolean;
  items: AlertHistoryView[];
}
export interface PatientAlertRepository {
  write(
    context: ClinicalContext,
    command: PatientAlertCommand,
    correlationId: string,
  ): Promise<AlertWriteResult>;
  list(context: ClinicalContext, query: AlertListQuery): Promise<PatientAlertList>;
  history(
    context: ClinicalContext,
    alertId: string,
    page: number,
    limit: number,
  ): Promise<PatientAlertHistory>;
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
