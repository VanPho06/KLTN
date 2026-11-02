import type { DraftContent } from '../../domain/clinical-record.js';
import type { ClinicalRecordView } from './clinical-record.repository.js';
export interface SaveClinicalDraftCommand {
  expectedVersion:number; expectedVisitVersion:number; draftContent:DraftContent; idempotencyKey:string;
}
export interface ClinicalDraftSaveSummary {
  operationId:string;record:ClinicalRecordView;visitVersionAtSave:number;
}
export interface SaveClinicalDraftResult {summary:ClinicalDraftSaveSummary;replayed:boolean;}
export interface DraftHistoryQuery {page:number;limit:number;}
export interface DraftHistoryItem {
  id:string;occurredAt:string;actorAccountId:string;actorStaffId:string;
  beforeVersion:number;afterVersion:number;changedFields:string[];
}
