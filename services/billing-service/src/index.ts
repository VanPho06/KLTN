import { config } from './main/config.js';
import { connectBilling, assertBillingIndexes } from './infrastructure/database/mongodb/connection.js';
import { container, clock } from './main/container.js';
import { createApp } from './presentation/http/create-app.js';
import { IntegrationUseCase } from './application/usecases/integration.use-case.js';
async function main() { const cfg = config(); const { client, db } = await connectBilling(cfg.uri); await assertBillingIndexes(db).catch(async (e) => { await client.close(); throw e; }); const c = container(client, db, cfg); const server = createApp({ ...c, integration: new IntegrationUseCase(c.store, clock) }).listen(cfg.port, cfg.host, () => console.log('S6_READY', cfg.port)); const stop = () => server.close(() => void client.close()); process.once('SIGINT', stop); process.once('SIGTERM', stop); }
main().catch(e => { console.error('S6_START_FAILED', e instanceof Error && e.message.startsWith('S6_INDEX_REQUIRED:') ? e.message : e instanceof Error ? e.name : 'Unknown'); process.exitCode = 1; });
