import type { DiagnosticOrderSnapshot } from '@shms/diagnostic-events';
import type { ClinicalContext } from './clinical-context.port.js';
import type { DiagnosticDraftView } from './diagnostic-draft.repository.js';
import type { DiagnosticService } from './diagnostic-catalog.port.js';
export interface IssueDiagnosticCommand {
  expectedRecordVersion: number;
  expectedVisitVersion: number;
  expectedDraftVersion: number;
  reason: string;
  confirmed: true;
  idempotencyKey: string;
}
export interface DiagnosticIssueSummary {
  operationId: string;
  orderId: string;
  orderNo: string;
  eventId: string;
  status: 'ISSUED';
  recordVersion: number;
  visitVersionAtIssue: number;
  sourceDraftId: string;
  sourceDraftVersion: number;
  draftVersionAfterIssue: number;
  issuedAt: string;
}
export interface DiagnosticIssueResult {
  summary: DiagnosticIssueSummary;
  replayed: boolean;
}
export interface DiagnosticOrderView extends DiagnosticOrderSnapshot {
  status: 'ISSUED';
  version: 0;
  eventId: string;
  contentHash: string;
  reason: string;
}
export interface DiagnosticDeliveryView {
  status: 'PENDING' | 'PROCESSING' | 'FAILED' | 'PUBLISHED' | 'DEAD';
  attempts: number;
  publishedAt: string | null;
  lastError: string | null;
}
export interface DiagnosticIssueRepository {
  cancel?(c:ClinicalContext,orderId:string,itemId:string,reason:unknown):Promise<unknown>;
  replay(c: ClinicalContext, x: IssueDiagnosticCommand): Promise<DiagnosticIssueResult | null>;
  draftForIssue(c: ClinicalContext, x: IssueDiagnosticCommand): Promise<DiagnosticDraftView>;
  issue(
    c: ClinicalContext,
    x: IssueDiagnosticCommand,
    services: readonly DiagnosticService[],
    correlationId: string,
  ): Promise<DiagnosticIssueResult>;
  detail(
    c: ClinicalContext,
    orderId: string,
  ): Promise<{ order: DiagnosticOrderView; delivery: DiagnosticDeliveryView }>;
  list(
    c: ClinicalContext,
    q: { page: number; limit: number },
  ): Promise<{
    items: {
      orderId: string;
      orderNo: string;
      status: 'ISSUED';
      issuedAt: string;
      itemCount: number;
      eventId: string;
    }[];
    hasMore: boolean;
  }>;
}
