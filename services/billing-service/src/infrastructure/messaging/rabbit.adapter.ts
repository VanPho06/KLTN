import { createHmac } from 'node:crypto';
import { decodeDiagnosticEvent, readDiagnosticKey, InvalidDiagnosticEvent, diagnosticEventHash } from '@shms/diagnostic-events';
import { DIAGNOSTIC_EXCHANGE } from '@shms/diagnostic-events/rabbit';
import { confirmedPublish, type openBroker } from '@shms/clinical-events/rabbit';
import type { ChargeUseCases } from '../../application/usecases/charges.use-cases.js';
import type { Outbox, OutboxDeliveryPort } from '../../application/ports/store.port.js';
import type { DiagnosticReceipt, OutboundEvent } from '../../application/dto/contracts.js';
import { BillingError } from '../../domain/errors.js';
type Broker = Awaited<ReturnType<typeof openBroker>>;
export const INBOX_QUEUE = 'shms.billing.diagnostic-order-issued.v1', QUARANTINE = INBOX_QUEUE + '.quarantine', EXCHANGE = 'shms.billing.events.v1', AUDIT_QUEUE = 'shms.billing.events.audit.v1';
export async function setup(b: Broker) { const ch = b.channel; await ch.assertExchange(DIAGNOSTIC_EXCHANGE, 'direct', { durable: true }); const options = { durable: true, autoDelete: false, exclusive: false, arguments: { 'x-queue-type': 'classic' } }; await ch.assertQueue(INBOX_QUEUE, options); await ch.bindQueue(INBOX_QUEUE, DIAGNOSTIC_EXCHANGE, 'DiagnosticOrderIssued.v1'); await ch.assertQueue(QUARANTINE, options); await ch.assertExchange(EXCHANGE, 'direct', { durable: true }); await ch.assertQueue(AUDIT_QUEUE, options); for (const key of ['PaymentConfirmed.v1', 'InvoiceSettled.v1', 'RefundCompleted.v1'])
    await ch.bindQueue(AUDIT_QUEUE, EXCHANGE, key); }
export async function consume(b: Broker, uc: ChargeUseCases, secret: string) { const key = readDiagnosticKey(secret); await b.channel.prefetch(1); await b.channel.consume(INBOX_QUEUE, async (msg) => { if (!msg)
    return; try {
    const e = decodeDiagnosticEvent(msg.content, msg.properties.headers?.['x-shms-signature'], key);
    const p = e.payload;
    await uc.receive({ eventId: e.eventId, sourcePayloadHash: diagnosticEventHash(e), correlationId: e.correlationId, facilityId: p.facilityId, patientId: p.patientId, visitId: p.visitId, sourceType: 'DIAGNOSTIC', sourceId: p.orderId, createdBy: p.actorAccountId, occurredAt: p.issuedAt, items: p.items.map(i => ({ sourceLineId: i.itemId, serviceId: i.serviceId, description: i.serviceSnapshot.name, quantity: 1 })) });
    b.channel.ack(msg);
}
catch (e) {
    if (e instanceof InvalidDiagnosticEvent || (e instanceof BillingError && e.code === 'EVENT_PAYLOAD_CONFLICT')) {
        try {
            await confirmedPublish(b.channel, '', QUARANTINE, msg.content, { contentType: 'application/json', headers: { 'x-error': 'INVALID_SOURCE_EVENT' } });
            b.channel.ack(msg);
        }
        catch {
            b.channel.nack(msg, false, true);
        }
    }
    else {
        await new Promise(r => setTimeout(r, 2000));
        b.channel.nack(msg, false, true);
    }
} }, { noAck: false }); }
export class BillingDeliveryAdapter implements OutboxDeliveryPort {
    constructor(private readonly b: Broker, private readonly s4: string, private readonly s4Key: string, private readonly eventKey: string) { }
    async deliver(row: Outbox) {
        if (row.target === 'S4') {
            const p = row.payload as DiagnosticReceipt;
            const r = await fetch(this.s4 + '/internal/billing/payments/confirm', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-shms-billing-key': this.s4Key }, body: JSON.stringify(p), signal: AbortSignal.timeout(5000), redirect: 'error' });
            if (!r.ok)
                throw Error('S4_DELIVERY_FAILED');
            const raw: unknown = await r.json();
            if (typeof raw !== 'object' || raw === null || !('data' in raw) || typeof raw.data !== 'object' || raw.data === null || !('taskId' in raw.data) || typeof raw.data.taskId !== 'string' || !/^[a-f0-9]{24}$/.test(raw.data.taskId))
                throw Error('S4_RECEIPT_INVALID');
            return;
        }
        const p = row.payload as OutboundEvent;
        const bytes = Buffer.from(JSON.stringify(p));
        const signature = createHmac('sha256', Buffer.from(this.eventKey, 'hex')).update('shms:billing:v1\0').update(bytes).digest('hex');
        await confirmedPublish(this.b.channel, EXCHANGE, p.eventType, bytes, { contentType: 'application/json', contentEncoding: 'utf-8', messageId: p.eventId, type: p.eventType, appId: 'billing-service', headers: { 'x-shms-signature': signature } });
    }
}
