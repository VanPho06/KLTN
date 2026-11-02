import 'dotenv/config';
import { openBroker, rabbitUrl } from '@shms/clinical-events/rabbit';
import { setupDiagnosticTopology } from '@shms/diagnostic-events/rabbit';
async function main() {
  const b = await openBroker(rabbitUrl(process.env));
  try {
    await setupDiagnosticTopology(b.channel);
    console.log('DIAGNOSTIC_TOPOLOGY_READY');
  } finally {
    await b.connection.close().catch(() => {});
  }
}
main().catch(() => {
  console.error('DIAGNOSTIC_TOPOLOGY_FAILED');
  process.exitCode = 1;
});
