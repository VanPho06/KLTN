import { openBroker, rabbitUrl } from '@shms/clinical-events/rabbit';
import { config } from '../config.js';
import { clock } from '../container.js';
import { connectBilling, assertBillingIndexes } from '../../infrastructure/database/mongodb/connection.js';
import { MongoOutboxQueue } from '../../infrastructure/database/mongodb/repositories/mongo-outbox.repository.js';
import { BillingDeliveryAdapter, setup } from '../../infrastructure/messaging/rabbit.adapter.js';
import { PublishOutboxUseCase } from '../../application/usecases/outbox.use-case.js';
const cfg = config(), { client, db } = await connectBilling(cfg.uri);
await assertBillingIndexes(db).catch(async (e) => { await client.close(); throw e; });
let stopping = false;
process.once('SIGINT', () => { stopping = true; });
process.once('SIGTERM', () => { stopping = true; });
const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
try {
    while (!stopping) {
        let b: Awaited<ReturnType<typeof openBroker>> | undefined;
        try {
            b = await openBroker(rabbitUrl(process.env));
            let closed = false;
            b.connection.once('close', () => { closed = true; });
            b.channel.once('close', () => { closed = true; });
            await setup(b);
            const uc = new PublishOutboxUseCase(new MongoOutboxQueue(db), new BillingDeliveryAdapter(b, cfg.s4, cfg.s4Key, cfg.eventKey), clock);
            console.log('S6_OUTBOX_READY');
            while (!stopping && !closed) {
                if (!await uc.tick())
                    await wait(500);
            }
        }
        catch {
            console.error('S6_OUTBOX_RECONNECT');
            await wait(2000);
        }
        finally {
            await b?.connection.close().catch(() => { });
        }
    }
}
finally {
    await client.close();
}
