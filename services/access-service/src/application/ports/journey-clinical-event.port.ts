
import type {
  JourneyClinicalPlanApproved,
} from '@shms/clinical-events/journey';

export interface JourneyClinicalReceiveResult {
  status: 'PROCESSED' | 'DEAD';
  replayed: boolean;
  reason: string | null;
}

export interface JourneyClinicalEventReceiverPort {
  apply(
    event: JourneyClinicalPlanApproved,
  ): Promise<JourneyClinicalReceiveResult>;
}

export class JourneyEventCollisionError extends Error {
  constructor() {
    super('JOURNEY_EVENT_ID_REUSED');
    this.name = 'JourneyEventCollisionError';
  }
}
