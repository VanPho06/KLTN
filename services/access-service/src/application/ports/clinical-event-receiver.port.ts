import type { ClinicalRecordSigned } from '@shms/clinical-events';
export interface ClinicalEventResult { status: 'PROCESSED' | 'DEAD'; replayed: boolean; reason: string | null; }
export interface ClinicalEventReceiver { apply(event: ClinicalRecordSigned): Promise<ClinicalEventResult>; }
export class ClinicalEventCollisionError extends Error {
  constructor() { super('EVENT_ID_REUSED'); this.name = 'ClinicalEventCollisionError'; }
}
