import { type openBroker } from '@shms/clinical-events/rabbit';
import { DIAGNOSTIC_EVENT_TYPE } from './index.js';
export const DIAGNOSTIC_EXCHANGE = 'shms.diagnostic.events.v1';
export const DIAGNOSTIC_QUEUE = 'shms.diagnostics.order-issued.v1';
export const DIAGNOSTIC_QUARANTINE = `${DIAGNOSTIC_QUEUE}.quarantine`;
export async function setupDiagnosticTopology(
  channel: Awaited<ReturnType<typeof openBroker>>['channel'],
) {
  await channel.assertExchange(DIAGNOSTIC_EXCHANGE, 'direct', { durable: true });
  await channel.assertQueue(DIAGNOSTIC_QUEUE, {
    durable: true,
    autoDelete: false,
    exclusive: false,
    arguments: { 'x-queue-type': 'classic' },
  });
  await channel.bindQueue(DIAGNOSTIC_QUEUE, DIAGNOSTIC_EXCHANGE, DIAGNOSTIC_EVENT_TYPE);
  await channel.assertQueue(DIAGNOSTIC_QUARANTINE, {
    durable: true,
    autoDelete: false,
    exclusive: false,
    arguments: { 'x-queue-type': 'classic' },
  });
}
