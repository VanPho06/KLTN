import 'dotenv/config';
import mongoose from 'mongoose';
import { readSigningKey } from '@shms/clinical-events';
import { openBroker, rabbitUrl, EXCHANGE } from '@shms/clinical-events/rabbit';
import { pause, stopSignal, requiredMongoUri } from '@shms/clinical-events/worker';
import { connectClinicalDatabase } from '../../infrastructure/database/mongoose/connection.js';
import { assertClinicalStorage } from '../../infrastructure/database/mongoose/clinical-storage.js';
import { MongoClinicalOutbox } from '../../infrastructure/database/mongoose/mongo-clinical-outbox.js';
import { RabbitClinicalPublisher } from '../../infrastructure/messaging/rabbit-clinical-publisher.js';
import { PublishClinicalOutboxUseCase } from '../../application/usecases/publish-clinical-outbox.use-case.js';
async function main() {
  const url = rabbitUrl(process.env), key = readSigningKey(process.env.CLINICAL_EVENT_HMAC_KEY);
  const stop = stopSignal();
  try {
    await connectClinicalDatabase(requiredMongoUri(process.env)); await assertClinicalStorage(mongoose.connection);
    const outbox = new MongoClinicalOutbox(mongoose.connection);
    while (!stop.signal.aborted) {
      let broker: Awaited<ReturnType<typeof openBroker>> | undefined;
      try {
        broker = await openBroker(url); await broker.channel.checkExchange(EXCHANGE);
        let closed = false; broker.connection.once('close', () => { closed = true; }); broker.channel.once('close', () => { closed = true; });
        const publish = new PublishClinicalOutboxUseCase(outbox, new RabbitClinicalPublisher(broker.channel, key));
        console.log('CLINICAL_OUTBOX_CONNECTED');
        while (!stop.signal.aborted && !closed) {
          const result = await publish.execute();
          if (result === 'IDLE') await pause(1000, stop.signal);
          else console.log('CLINICAL_OUTBOX_RESULT', { result });
        }
      } catch { if (!stop.signal.aborted) console.error('CLINICAL_OUTBOX_RECONNECT: kiểm tra MongoDB/RabbitMQ và outbox_events'); }
      finally { if (broker) await broker.connection.close().catch(() => {}); }
      if (!stop.signal.aborted) await pause(5000, stop.signal);
    }
  } finally { stop.cleanup(); await mongoose.disconnect(); }
}
main().catch(() => { console.error('CLINICAL_OUTBOX_START_FAILED: kiểm tra .env, database và db:indexes S3.3'); process.exitCode = 1; });
