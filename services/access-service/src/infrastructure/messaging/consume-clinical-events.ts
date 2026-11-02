import { createHash, randomUUID } from 'node:crypto';
import { decodeSignedEvent, InvalidClinicalEvent, EVENT_TYPE, isEventId } from '@shms/clinical-events';
import { confirmedPublish, QUEUE, QUARANTINE, BrokerUnavailable, type openBroker, type ConsumeMessage } from '@shms/clinical-events/rabbit';
import { ClinicalEventCollisionError } from '../../application/ports/clinical-event-receiver.port.js';
import type { ReceiveClinicalSignatureUseCase } from '../../application/usecases/receive-clinical-signature.use-case.js';
type Broker = Awaited<ReturnType<typeof openBroker>>;

// This function only returns once processing/quarantine is durable. Caller may ACK then.
export async function handleClinicalDelivery(message: ConsumeMessage, receiver: Pick<ReceiveClinicalSignatureUseCase,'execute'>,
  key: Buffer, quarantine: (summary: Buffer) => Promise<void>) {
  try {
    const e = decodeSignedEvent(message.content, message.properties.headers?.['x-shms-signature'], key);
    const p = message.properties;
    if (p.messageId !== e.eventId || p.type !== EVENT_TYPE || p.appId !== 'clinical-service' ||
        p.contentType !== 'application/json' || p.contentEncoding !== 'utf-8' || p.correlationId !== e.correlationId) {
      throw new InvalidClinicalEvent('EVENT_METADATA_INVALID');
    }
    const result = await receiver.execute(e);
    console.log('CLINICAL_INBOX_RESULT', { eventId:e.eventId, ...result });
  } catch (error) {
    if (!(error instanceof InvalidClinicalEvent) && !(error instanceof ClinicalEventCollisionError)) throw error;
    const reason = error instanceof InvalidClinicalEvent ? error.code : 'EVENT_ID_REUSED';
    // Do not put raw untrusted content or headers into logs/quarantine.
    await quarantine(Buffer.from(JSON.stringify({ reason, receivedAt:new Date().toISOString(),
      messageId:isEventId(message.properties.messageId)?message.properties.messageId:null,
      bodyBytes:message.content.length, bodySha256:createHash('sha256').update(message.content).digest('hex'),
    })));
    console.error('CLINICAL_EVENT_QUARANTINED', { reason });
  }
}

export async function consumeClinicalEvents(broker: Broker, receiver: Pick<ReceiveClinicalSignatureUseCase,'execute'>, key: Buffer, signal: AbortSignal) {
  const { channel, connection } = broker;
  await channel.checkQueue(QUEUE); await channel.checkQueue(QUARANTINE); await channel.prefetch(1);
  let finished = false, failure: unknown, current: Promise<void> | undefined;
  let finish!: (error?: unknown) => void;
  const ended = new Promise<void>(resolve => { finish = error => { if (finished) return; finished=true; failure=error; resolve(); }; });
  const onClose = () => finish(new BrokerUnavailable());
  const onAbort = () => finish();
  connection.once('close',onClose); channel.once('close',onClose); signal.addEventListener('abort',onAbort,{once:true});
  try {
    if (signal.aborted) return;
    const consumer = await channel.consume(QUEUE, message => {
      if (!message) { finish(new BrokerUnavailable()); return; }
      if (finished) return; // Leave unacked; connection closure requeues it.
      current = handleClinicalDelivery(message,receiver,key,summary => confirmedPublish(channel,'',QUARANTINE,summary,{
        contentType:'application/json',messageId:randomUUID(),appId:'access-service',type:'ClinicalEventQuarantine.v1',
      })).then(() => { if (!finished) channel.ack(message); }).catch(error => finish(error));
    }, { noAck:false });
    console.log('CLINICAL_INBOX_CONSUMING');
    await ended;
    // Stop delivery before closing the connection. An in-flight transaction may commit;
    // if ACK was not sent, Inbox makes its next delivery harmless.
    await Promise.race([channel.cancel(consumer.consumerTag).catch(() => {}),new Promise<void>(r => { const t=setTimeout(r,3000);t.unref(); })]);
    await connection.close().catch(() => {});
    await current;
    if (failure) throw failure;
  } finally {
    connection.off('close',onClose);channel.off('close',onClose);signal.removeEventListener('abort',onAbort);
  }
}
