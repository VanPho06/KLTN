import 'dotenv/config';
import { openBroker, rabbitUrl, setupTopology } from '@shms/clinical-events/rabbit';
async function main() {
  const broker = await openBroker(rabbitUrl(process.env));
  try { await setupTopology(broker.channel); console.log('CLINICAL_EVENT_TOPOLOGY_READY'); }
  finally { await broker.connection.close().catch(() => {}); }
}
main().catch((error: unknown) => {
  const err = error instanceof Error ? error : null;

  console.error('CLINICAL_TOPOLOGY_FAILED', {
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
