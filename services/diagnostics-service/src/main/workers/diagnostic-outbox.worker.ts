import 'dotenv/config';
import { openBroker, rabbitUrl } from '@shms/clinical-events/rabbit';
import { connect, close } from '../../infrastructure/database/mongodb/connection.js';
import { assertStorage } from '../../infrastructure/database/mongodb/storage.js';
import { MongoOutboxRepository } from '../../infrastructure/database/mongodb/repositories/mongo-outbox.repository.js';
import { RabbitResultPublisher } from '../../infrastructure/messaging/rabbit-diagnostics.adapter.js';
import { PublishDiagnosticOutboxUseCase } from '../../application/usecases/publish-outbox.use-case.js';
async function main() {
    const key = process.env.DIAGNOSTIC_RESULT_HMAC_KEY ?? '';
    if (!/^[a-f0-9]{64}$/i.test(key)) throw Error('DIAGNOSTIC_RESULT_HMAC_KEY_INVALID');
    await connect(); await assertStorage();
    const b = await openBroker(rabbitUrl(process.env));
    try {
        const useCase = new PublishDiagnosticOutboxUseCase(new MongoOutboxRepository(), new RabbitResultPublisher(b, key));
        await b.channel.checkExchange(
            'shms.diagnostics.results.v1'
        );

        console.log('S4_DIAGNOSTIC_OUTBOX_READY');
        for (; ;) {
            const result = await useCase.execute();

            if (result === 'PUBLISHED') {
                console.log('S4_DIAGNOSTIC_EVENT_PUBLISHED');
            }

            if (result === 'RETRY') {
                console.warn('S4_DIAGNOSTIC_OUTBOX_RETRY');
            }

            if (result !== 'PUBLISHED') {
                await new Promise(resolve =>
                    setTimeout(resolve, result === 'IDLE' ? 800 : 2500)
                );
            }
        }
    } finally { await b.connection.close().catch(() => { }); await close(); }
}
main().catch(e => { console.error('S4_OUTBOX_FAILED', e instanceof Error ? e.name : 'Unknown'); process.exitCode = 1; });
