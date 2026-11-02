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
  write(
    context: ClinicalContext,
    command: ObservationCommand,
    correlationId: string,
  ): Promise<ObservationResult>;
  list(context: ClinicalContext, view: 'current' | 'history'): Promise<ObservationList>;
}
