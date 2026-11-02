import { connect, type ChannelModel, type ConfirmChannel, type ConsumeMessage, type Options } from 'amqplib';
export type { ConsumeMessage } from 'amqplib';
export const EXCHANGE = 'shms.clinical.events.v1';
export const QUEUE = 'shms.access.clinical-record-signed.v1';
export const QUARANTINE = `${QUEUE}.quarantine`;
export const ROUTING_KEY = 'ClinicalRecordSigned.v1';
export class BrokerUnavailable extends Error { constructor() { super('BROKER_UNAVAILABLE'); this.name = 'BrokerUnavailable'; } }
export function rabbitUrl(env: NodeJS.ProcessEnv): string {
  const value = env.RABBITMQ_URL;
  if (!value) throw new Error('Thiếu RABBITMQ_URL');
  let url: URL; try { url = new URL(value); } catch { throw new Error('RABBITMQ_URL không hợp lệ'); }
  if (!['amqp:', 'amqps:'].includes(url.protocol)) throw new Error('RABBITMQ_URL phải dùng amqp/amqps');
  if (env.NODE_ENV === 'production' && url.protocol !== 'amqps:') throw new Error('Production cần amqps');
  // Bounded heartbeat; no log of URL/password.
  url.searchParams.set('heartbeat', '10'); return url.toString();
}
export async function openBroker(url: string): Promise<{ connection: ChannelModel; channel: ConfirmChannel }> {
  const connection = await connect(url, { timeout: 5000 });
  connection.on('error', () => {}); // caller handles close; never print credential-bearing errors
  try {
    const channel = await connection.createConfirmChannel(); channel.on('error', () => {});
    return { connection, channel };
  } catch (error) { await connection.close().catch(() => {}); throw error; }
}
export async function setupTopology(channel: ConfirmChannel) {
  await channel.assertExchange(EXCHANGE, 'direct', { durable: true });
  // Classic durable queues on local demo. No delivery-limit that could drop DB-outage retries.
  await channel.assertQueue(QUEUE, { durable: true, autoDelete: false, exclusive: false, arguments: { 'x-queue-type': 'classic' } });
  await channel.bindQueue(QUEUE, EXCHANGE, ROUTING_KEY);
  await channel.assertQueue(QUARANTINE, { durable: true, autoDelete: false, exclusive: false, arguments: { 'x-queue-type': 'classic' } });
}
// One publish in flight per channel. Mandatory-return AND broker-confirm both matter.
export async function confirmedPublish(channel: ConfirmChannel, exchange: string, routingKey: string, bytes: Buffer, options: Options.Publish, timeoutMs = 10000): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let returned = false, settled = false;
    const onReturn = (_message: ConsumeMessage) => { returned = true; };
    const onClose = () => finish(new BrokerUnavailable());
    const onError = () => finish(new BrokerUnavailable());
    const timer = setTimeout(() => finish(new BrokerUnavailable()), timeoutMs);
    function finish(error?: Error) {
      if (settled) return; settled = true; clearTimeout(timer);
      channel.off('return', onReturn); channel.off('close', onClose); channel.off('error', onError);
      if (error) reject(error); else resolve();
    }
    channel.on('return', onReturn); channel.once('close', onClose); channel.once('error', onError);
    try {
      channel.publish(exchange, routingKey, bytes, { ...options, mandatory: true, persistent: true }, (error: unknown) => {
        finish(error || returned ? new BrokerUnavailable() : undefined);
      });
      // No further publish until confirmation; messages <=8KB so no unbounded buffering.
    } catch { finish(new BrokerUnavailable()); }
  });
}
