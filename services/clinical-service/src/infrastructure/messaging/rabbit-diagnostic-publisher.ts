import {
  diagnosticEventBytes,
  signDiagnosticBytes,
  DIAGNOSTIC_EVENT_TYPE,
  type DiagnosticOrderIssued,
} from '@shms/diagnostic-events';
import { DIAGNOSTIC_EXCHANGE } from '@shms/diagnostic-events/rabbit';
import { confirmedPublish, type openBroker } from '@shms/clinical-events/rabbit';
import type { DiagnosticEventPublisher } from '../../application/usecases/publish-diagnostic-outbox.use-case.js';
type Broker = Awaited<ReturnType<typeof openBroker>>;
export class RabbitDiagnosticPublisher implements DiagnosticEventPublisher {
  constructor(
    private readonly channel: Broker['channel'],
    private readonly key: Buffer,
  ) {}
  async publish(event: DiagnosticOrderIssued) {
    const bytes = diagnosticEventBytes(event);
    await confirmedPublish(this.channel, DIAGNOSTIC_EXCHANGE, DIAGNOSTIC_EVENT_TYPE, bytes, {
      contentType: 'application/json',
      contentEncoding: 'utf-8',
      messageId: event.eventId,
      type: DIAGNOSTIC_EVENT_TYPE,
      appId: 'clinical-service',
      correlationId: event.correlationId,
      headers: { 'x-shms-signature': signDiagnosticBytes(bytes, this.key) },
    });
  }
}
