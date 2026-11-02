import { parseJourneyClinicalEvent, InvalidJourneyEvent, type JourneyClinicalPlanApproved } from '@shms/clinical-events/journey';
import type { ClinicalOutbox } from '../ports/clinical-outbox.port.js';

export interface JourneyEventPublisher { publish(event:JourneyClinicalPlanApproved):Promise<void>; }
/** Reuses existing Outbox lease/claim/confirmation semantics; does not touch ClinicalRecordSigned processor. */
export class PublishJourneyClinicalOutboxUseCase {
  constructor(private readonly outbox:ClinicalOutbox,private readonly publisher:JourneyEventPublisher){}
  async execute():Promise<'IDLE'|'PUBLISHED'|'DEAD'|'LEASE_LOST'> {
    const lease=await this.outbox.claim();if(!lease)return 'IDLE';
    if(lease.attempts>8)return await this.outbox.failed(lease,'PUBLISH_RETRY_EXHAUSTED',true)?'DEAD':'LEASE_LOST';
    let event:JourneyClinicalPlanApproved;
    try{event=parseJourneyClinicalEvent(lease.event);}catch(e){
      if(!(e instanceof InvalidJourneyEvent))throw e;
      return await this.outbox.failed(lease,e.code,true)?'DEAD':'LEASE_LOST';
    }
    try{await this.publisher.publish(event);}catch(e){
      await this.outbox.failed(lease,'BROKER_PUBLISH_NOT_CONFIRMED',lease.attempts>=8);
      throw e;
    }
    return await this.outbox.published(lease)?'PUBLISHED':'LEASE_LOST';
  }
}
