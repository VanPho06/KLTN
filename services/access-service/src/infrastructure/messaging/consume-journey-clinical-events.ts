
import { createHash, randomUUID } from 'node:crypto';

import {
  decodeSignedJourneyEvent,
  InvalidJourneyEvent,
  JOURNEY_EVENT_TYPE,
  JOURNEY_QUEUE,
  JOURNEY_QUARANTINE,
} from '@shms/clinical-events/journey';

import {
  confirmedPublish,
  BrokerUnavailable,
  type openBroker,
  type ConsumeMessage,
} from '@shms/clinical-events/rabbit';

import {
  JourneyEventCollisionError,
} from '../../application/ports/journey-clinical-event.port.js';

import type {
  ReceiveJourneyClinicalUseCase,
} from '../../application/usecases/receive-journey-clinical.use-case.js';

type Broker = Awaited<ReturnType<typeof openBroker>>;

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handleJourneyDelivery(
  message: ConsumeMessage,
  receiver: Pick<ReceiveJourneyClinicalUseCase, 'execute'>,
  signingKey: Buffer,
  quarantine: (body: Buffer) => Promise<void>,
): Promise<void> {
  try {
    const event = decodeSignedJourneyEvent(
      message.content,
      message.properties.headers?.['x-shms-journey-signature'],
      signingKey,
    );

    const properties = message.properties;

    if (
      properties.messageId !== event.eventId ||
      properties.type !== JOURNEY_EVENT_TYPE ||
      properties.appId !== 'clinical-service' ||
      properties.contentType !== 'application/json' ||
      properties.contentEncoding !== 'utf-8' ||
      properties.correlationId !== event.correlationId
    ) {
      throw new InvalidJourneyEvent(
        'JOURNEY_EVENT_METADATA_INVALID',
      );
    }

    const result = await receiver.execute(event);

    console.log('JOURNEY_INBOX_RESULT', {
      eventId: event.eventId,
      status: result.status,
      replayed: result.replayed,
      reason: result.reason,
    });
  } catch (error: unknown) {
    if (
      !(error instanceof InvalidJourneyEvent) &&
      !(error instanceof JourneyEventCollisionError)
    ) {
      // Database/broker errors must leave the message unacked.
      throw error;
    }

    const reason = error instanceof InvalidJourneyEvent
      ? error.code
      : 'JOURNEY_EVENT_ID_REUSED';

    const summary = {
      reason,
      receivedAt: new Date().toISOString(),
      messageId:
        typeof message.properties.messageId === 'string' &&
        UUID.test(message.properties.messageId)
          ? message.properties.messageId
          : null,
      bodyBytes: message.content.length,
      bodySha256: createHash('sha256')
        .update(message.content)
        .digest('hex'),
    };

    // Never copy untrusted raw clinical events to quarantine.
    await quarantine(Buffer.from(JSON.stringify(summary)));

    console.error('JOURNEY_EVENT_QUARANTINED', { reason });
  }
}

export async function consumeJourneyClinicalEvents(
  broker: Broker,
  receiver: Pick<ReceiveJourneyClinicalUseCase, 'execute'>,
  signingKey: Buffer,
  signal: AbortSignal,
): Promise<void> {
  const { channel, connection } = broker;

  await channel.checkQueue(JOURNEY_QUEUE);
  await channel.checkQueue(JOURNEY_QUARANTINE);
  await channel.prefetch(1);

  let finished = false;
  let failure: unknown;
  let current: Promise<void> | undefined;

  let finish!: (error?: unknown) => void;

  const ended = new Promise<void>(resolve => {
    finish = error => {
      if (finished) return;
      finished = true;
      failure = error;
      resolve();
    };
  });

  const onClose = () => finish(new BrokerUnavailable());
  const onAbort = () => finish();

  connection.once('close', onClose);
  channel.once('close', onClose);
  signal.addEventListener('abort', onAbort, { once: true });

  try {
    if (signal.aborted) return;

    const consumer = await channel.consume(
      JOURNEY_QUEUE,
      message => {
        if (!message) {
          finish(new BrokerUnavailable());
          return;
        }

        if (finished) return;

        current = handleJourneyDelivery(
          message,
          receiver,
          signingKey,
          body =>
            confirmedPublish(
              channel,
              '',
              JOURNEY_QUARANTINE,
              body,
              {
                contentType: 'application/json',
                messageId: randomUUID(),
                appId: 'access-service',
                type: 'JourneyEventQuarantine.v1',
              },
            ),
        )
          .then(() => {
            if (!finished) channel.ack(message);
          })
          .catch(error => finish(error));
      },
      { noAck: false },
    );

    console.log('JOURNEY_INBOX_CONSUMING');

    await ended;

    await Promise.race([
      channel.cancel(consumer.consumerTag).catch(() => {}),
      new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 3000);
        timer.unref();
      }),
    ]);

    await connection.close().catch(() => {});
    await current;

    if (failure) throw failure;
  } finally {
    connection.off('close', onClose);
    channel.off('close', onClose);
    signal.removeEventListener('abort', onAbort);
  }
}
