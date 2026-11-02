import type { ClinicalRecordSigned } from '@shms/clinical-events';
export interface OutboxLease { id: string; token: string; attempts: number; event: unknown; }
export interface ClinicalOutbox {
  claim(): Promise<OutboxLease | null>;
  published(lease: OutboxLease): Promise<boolean>;
  failed(lease: OutboxLease, code: string, permanent: boolean): Promise<boolean>;
}
export interface ClinicalEventPublisher { publish(event: ClinicalRecordSigned): Promise<void>; }
