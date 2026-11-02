import { journeyEventBytes, signJourneyEvent, JOURNEY_EVENT_TYPE,
  JOURNEY_ROUTING_KEY, type JourneyClinicalPlanApproved } from '@shms/clinical-events/journey';
import { confirmedPublish, EXCHANGE, type openBroker } from '@shms/clinical-events/rabbit';
import type { JourneyEventPublisher } from '../../application/usecases/publish-journey-clinical-outbox.use-case.js';
type Broker=Awaited<ReturnType<typeof openBroker>>;
export class RabbitJourneyClinicalPublisher implements JourneyEventPublisher {
  constructor(private readonly channel:Broker['channel'],private readonly key:Buffer){}
  async publish(event:JourneyClinicalPlanApproved):Promise<void>{
    const bytes=journeyEventBytes(event);
    await confirmedPublish(this.channel,EXCHANGE,JOURNEY_ROUTING_KEY,bytes,{
      contentType:'application/json',contentEncoding:'utf-8',messageId:event.eventId,
      type:JOURNEY_EVENT_TYPE,appId:'clinical-service',correlationId:event.correlationId,
      headers:{'x-shms-journey-signature':signJourneyEvent(bytes,this.key)},
    });
  }
}
