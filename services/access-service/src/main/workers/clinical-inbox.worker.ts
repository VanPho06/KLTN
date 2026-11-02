import 'dotenv/config';
import mongoose from 'mongoose';
import { readSigningKey } from '@shms/clinical-events';
import { openBroker, rabbitUrl } from '@shms/clinical-events/rabbit';
import { pause, stopSignal, requiredMongoUri } from '@shms/clinical-events/worker';
import { connectAccessDatabase } from '../../infrastructure/database/mongoose/connection.js';
import { assertQueueStorage } from '../../infrastructure/database/mongoose/repositories/queue-storage.js';
import { assertClinicalInbox } from '../../infrastructure/database/mongoose/repositories/clinical-inbox-storage.js';
import { MongoClinicalEventReceiver } from '../../infrastructure/database/mongoose/mongo-clinical-event-receiver.js';
import { ReceiveClinicalSignatureUseCase } from '../../application/usecases/receive-clinical-signature.use-case.js';
import { consumeClinicalEvents } from '../../infrastructure/messaging/consume-clinical-events.js';
async function main() {
  const url=rabbitUrl(process.env),key=readSigningKey(process.env.CLINICAL_EVENT_HMAC_KEY),stop=stopSignal();
  try {
    await connectAccessDatabase(requiredMongoUri(process.env));
    await assertQueueStorage(mongoose.connection);await assertClinicalInbox(mongoose.connection);
    const receiver=new ReceiveClinicalSignatureUseCase(new MongoClinicalEventReceiver(mongoose.connection));
    while(!stop.signal.aborted) {
      let broker:Awaited<ReturnType<typeof openBroker>>|undefined;
      try { broker=await openBroker(url);await consumeClinicalEvents(broker,receiver,key,stop.signal); }
      catch { if(!stop.signal.aborted)console.error('CLINICAL_INBOX_RECONNECT: kiểm tra DB/broker/guard; yêu cầu chưa xử lý sẽ được gửi lại'); }
      finally { if(broker)await broker.connection.close().catch(()=>{}); }
      // Infrastructure errors leave message UNACKED. Backoff avoids a nack/requeue hot loop.
      if(!stop.signal.aborted)await pause(5000,stop.signal);
    }
  } finally { stop.cleanup();await mongoose.disconnect(); }
}
main().catch(()=>{console.error('CLINICAL_INBOX_START_FAILED: kiểm tra .env, db:indexes S2 và db:events:indexes');process.exitCode=1;});
