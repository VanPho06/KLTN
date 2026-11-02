import { eventBytes, signEventBytes, EVENT_TYPE, type ClinicalRecordSigned } from '@shms/clinical-events';
import { confirmedPublish, EXCHANGE, ROUTING_KEY, type openBroker } from '@shms/clinical-events/rabbit';
import type { ClinicalEventPublisher } from '../../application/ports/clinical-outbox.port.js';
type Broker = Awaited<ReturnType<typeof openBroker>>;
export class RabbitClinicalPublisher implements ClinicalEventPublisher {
  constructor(private readonly channel: Broker['channel'], private readonly key: Buffer) {}
  async publish(event: ClinicalRecordSigned) {
    const bytes = eventBytes(event);
    await confirmedPublish(this.channel, EXCHANGE, ROUTING_KEY, bytes, {
      contentType: 'application/json', contentEncoding: 'utf-8', messageId: event.eventId,
      type: EVENT_TYPE, appId: 'clinical-service', correlationId: event.correlationId,
      headers: { 'x-shms-signature': signEventBytes(bytes, this.key) },
    });
  }
}
