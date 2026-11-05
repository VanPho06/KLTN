
import 'dotenv/config';
import mongoose from 'mongoose';

import {
  readSigningKey,
} from '@shms/clinical-events';

import {
  openBroker,
  rabbitUrl,
} from '@shms/clinical-events/rabbit';

import {
  pause,
  stopSignal,
  requiredMongoUri,
} from '@shms/clinical-events/worker';

import {
  connectAccessDatabase,
} from '../../infrastructure/database/mongoose/connection.js';

import {
  assertJourneyClinicalInbox,
} from '../../infrastructure/database/mongoose/repositories/journey-clinical-inbox-storage.js';

import {
  MongoJourneyClinicalEventReceiver,
} from '../../infrastructure/database/mongoose/mongo-journey-clinical-event.receiver.js';

import {
  ReceiveJourneyClinicalUseCase,
} from '../../application/usecases/receive-journey-clinical.use-case.js';

import {
  consumeJourneyClinicalEvents,
} from '../../infrastructure/messaging/consume-journey-clinical-events.js';

async function main(): Promise<void> {
  const url = rabbitUrl(process.env);
  const key = readSigningKey(
    process.env.CLINICAL_EVENT_HMAC_KEY,
  );

  const stop = stopSignal();

  try {
    await connectAccessDatabase(
      requiredMongoUri(process.env),
    );

    await assertJourneyClinicalInbox(mongoose.connection);

    const receiver = new ReceiveJourneyClinicalUseCase(
      new MongoJourneyClinicalEventReceiver(
        mongoose.connection,
      ),
    );

    while (!stop.signal.aborted) {
      let broker:
        | Awaited<ReturnType<typeof openBroker>>
        | undefined;

      try {
        broker = await openBroker(url);

        await consumeJourneyClinicalEvents(
          broker,
          receiver,
          key,
          stop.signal,
        );
      } catch {
        if (!stop.signal.aborted) {
          console.error('JOURNEY_INBOX_RECONNECT');
        }
      } finally {
        if (broker) {
          await broker.connection.close().catch(() => {});
        }
      }

      if (!stop.signal.aborted) {
        await pause(5000, stop.signal);
      }
    }
  } finally {
    stop.cleanup();
    await mongoose.disconnect();
  }
}

main().catch((error: unknown) => {
  const err = error instanceof Error ? error : null;

  console.error('JOURNEY_INBOX_START_FAILED', {
    name: err?.name ?? 'UnknownError',
    message: err?.message
      ?.replace(/(amqps?:\/\/)[^@\s]+@/g, '$1***@')
      ?? 'Unknown error',
    code:
      error && typeof error === 'object' && 'code' in error
        ? error.code
        : undefined,
  });

  process.exitCode = 1;
});