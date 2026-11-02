import { InvalidClinicalEvent, parseClinicalEvent } from '@shms/clinical-events';
import type { ClinicalOutbox, ClinicalEventPublisher } from '../ports/clinical-outbox.port.js';
export class PublishClinicalOutboxUseCase {
  constructor(private readonly outbox: ClinicalOutbox, private readonly publisher: ClinicalEventPublisher) {}
  async execute(): Promise<'IDLE' | 'PUBLISHED' | 'DEAD' | 'LEASE_LOST'> {
    const lease = await this.outbox.claim(); if (!lease) return 'IDLE';
    if (lease.attempts > 8) return await this.outbox.failed(lease, 'PUBLISH_RETRY_EXHAUSTED', true) ? 'DEAD' : 'LEASE_LOST';
    let event;
    try { event = parseClinicalEvent(lease.event); }
    catch (error) {
      if (!(error instanceof InvalidClinicalEvent)) throw error;
      return await this.outbox.failed(lease, error.code, true) ? 'DEAD' : 'LEASE_LOST';
    }
    try { await this.publisher.publish(event); }
    catch (error) {
      await this.outbox.failed(lease, 'BROKER_PUBLISH_NOT_CONFIRMED', lease.attempts >= 8);
      throw error; // worker drops this channel; no ambiguous late confirmation reused
    }
    // A DB failure here leaves a lease for recovery. Re-publish SAME eventId, never create another event.
    return await this.outbox.published(lease) ? 'PUBLISHED' : 'LEASE_LOST';
  }
}
