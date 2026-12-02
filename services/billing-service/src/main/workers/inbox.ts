import { openBroker, rabbitUrl } from '@shms/clinical-events/rabbit';
import { config } from '../config.js';
import { container } from '../container.js';
import { connectBilling, assertBillingIndexes } from '../../infrastructure/database/mongodb/connection.js';
import { consume, setup } from '../../infrastructure/messaging/rabbit.adapter.js';
import type { BillingDocument } from '../../infrastructure/database/mongodb/models/documents.js';
const cfg = config(), { client, db } = await connectBilling(cfg.uri), c = container(client, db, cfg);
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
            await consume(b, c.charges, cfg.diagnosticKey);
            console.log('S6_INBOX_READY');
            while (!stopping && !closed) {
                const row = await db.collection<BillingDocument<'inbox_events'>>('inbox_events').findOne({ status: 'PENDING' }, { sort: { receivedAt: 1 } });
                if (row) {
                    const result = await c.charges.process(row.facilityId.toHexString(), row._id.toHexString());
                    if (result.status === 'FAILED') console.warn('S6_CHARGE_FAILED', { inboxId: result.id, code: result.lastError });
                    else console.log('S6_CHARGE_PROCESSED', { inboxId: result.id });
                }
                else
                    await wait(500);
            }
        }
        catch {
            console.error('S6_INBOX_RECONNECT');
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
// SHMS Cashier Workspace patch: v1
