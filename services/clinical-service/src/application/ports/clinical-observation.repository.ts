import type {
  ObservationType,
  ObservationValue,
  ObservationStatus,
} from '../../domain/clinical-observation.js';
import type { ClinicalContext } from './clinical-context.port.js';
export interface ObservationView {
  id: string;
  facilityId: string;
  visitId: string;
  patientId: string;
  observationType: ObservationType;
  value: ObservationValue;
  measuredAt: string;
  recordedBy: string;
  status: ObservationStatus;
  correctionOfId: string | null;
  correctionReason: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}
interface Base {
  expectedVersion: number;
  expectedVisitVersion: number;
  idempotencyKey: string;
}
export type ObservationCommand =
  | (Base & {
      action: 'RECORD';
      observationType: ObservationType;
      value: ObservationValue;
      measuredAt: string;
    })
  | (Base & {
      action: 'CORRECT';
      targetId: string;
      value: unknown;
      measuredAt: string;
      reason: string;
    })
  | (Base & { action: 'VOID'; targetId: string; reason: string });
export interface ObservationBatchCommand extends Base {items:{observationType:ObservationType;value:ObservationValue;measuredAt:string}[];}
export interface ObservationBatchSummary {operationId:string;recordId:string;recordVersion:number;visitVersionAtWrite:number;observations:ObservationView[];}
export interface ObservationSummary {
  operationId: string;
  recordId: string;
  recordVersion: number;
  visitVersionAtWrite: number;
  observation: ObservationView;
}
export interface ObservationResult {
  summary: ObservationSummary;
  replayed: boolean;
}
export interface ObservationList {
  recordId: string;
  recordVersion: number;
  visitVersion: number;
  view: 'current' | 'history';
  totalHistory: number;
  items: (ObservationView & { isCurrent: boolean })[];
}
export interface ClinicalObservationRepository {
  writeBatch?(context:ClinicalContext,command:ObservationBatchCommand,correlationId:string):Promise<{summary:ObservationBatchSummary;replayed:boolean}>;
  write(
    context: ClinicalContext,
    command: ObservationCommand,
    correlationId: string,
  ): Promise<ObservationResult>;
  list(context: ClinicalContext, view: 'current' | 'history'): Promise<ObservationList>;
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
