import type { Actor } from '../dto/contracts.js';
import type { BillingStore, ClockIds } from '../ports/store.port.js';
import { InvoiceEntity } from '../../domain/entities/invoice.entity.js';
import { PaymentIntentEntity, type Payment, type PaymentIntent } from '../../domain/entities/payment.entity.js';
import { Money } from '../../domain/value-objects/money.vo.js';
import { check } from '../../domain/errors.js';
import { obj, id, key, positive, text, version } from '../validation/input.js';
import { audit, base, changed, required, enqueue, settlement } from './common.js';
import {transactionCode} from '../../domain/counter-transaction.policy.js';
import { assertNoDiagnosticCancellation } from './diagnostic-cancellation.use-case.js';
import { assertNoPendingRefund } from './invoice.use-cases.js';
export class PaymentUseCases {
    constructor(private readonly store: BillingStore, private readonly c: ClockIds) { }
    async createIntent(a: Actor, rawId: unknown, raw: unknown) {
        const iid = id(rawId), b = obj(raw, ['expectedVersion', 'amount', 'method', 'idempotencyKey', 'note', 'reference','manualCounter']), v = version(b.expectedVersion), amount = positive(b.amount), k = key(b.idempotencyKey), method = b.method;
        check(method === 'CASH' || method === 'CARD' || method === 'BANK_TRANSFER', 'PAYMENT_METHOD_UNSUPPORTED', 'Chỉ hỗ trợ thu tại quầy', 400);
        const note = b.note === undefined || b.note === null ? null : text(b.note, 1, 500), reference = b.reference === undefined || b.reference === null ? null : text(b.reference, 1, 100);
        check(b.manualCounter===undefined||b.manualCounter===true,'INVALID_INPUT');
        check(b.manualCounter!==true||reference===null,'INVALID_MANUAL_REFERENCE');
        check(method === 'CASH' || reference !== null || b.manualCounter===true, 'REFERENCE_REQUIRED', 'Cần mã giao dịch thực đã đối soát', 400);
        return this.store.write(a.facilityId, async (s) => {
            const prior = (await s.find('payment_intents', { idempotencyKey: k }, { limit: 1 }))[0];
            if (prior) {
                check(prior.invoiceId === iid && prior.requestedAmount === amount && prior.method === method && prior.note === note && prior.reference === reference && (prior.manualCounter===true)===(b.manualCounter===true) && prior.createdBy === a.accountId, 'IDEMPOTENCY_CONFLICT');
                return prior;
            }
            const i = required(await s.get('invoices', iid));
            InvoiceEntity.assertVersion(i, v);
            await assertNoDiagnosticCancellation(s,i.id);
            InvoiceEntity.assertCollectible(i, amount);
            await assertNoPendingRefund(s, iid);
            const intents = await s.find('payment_intents', { invoiceId: iid }, { limit: 10001 });
            check(intents.length <= 10000, 'INTENT_SCAN_LIMIT');
            const now = this.c.now();
            let reserved = 0;
            for (const p of intents) {
                if (p.status !== 'CREATED' && p.status !== 'PENDING')
                    continue;
                if (p.expiresAt <= now) {
                    await s.replace('payment_intents', changed({ ...p, status: 'EXPIRED' }, this.c), p.version);
                }
                else
                    reserved = Money.sum([reserved, p.requestedAmount]).value;
            }
            PaymentIntentEntity.assertAvailable(amount, i.balanceDue, reserved);
            const row: PaymentIntent = { ...base(a.facilityId, this.c), intentCode: 'PI-' + this.c.id(), invoiceId: iid, idempotencyKey: k, requestedAmount: amount, currency: 'VND', method, provider: null, providerRef: null, status: 'CREATED', expiresAt: new Date(Date.parse(now) + 15 * 60000).toISOString(), failureCode: null, createdBy: a.accountId, note, reference, ...(b.manualCounter===true?{manualCounter:true}:{}) };
            await s.insert('payment_intents', row);
            await audit(s, a, this.c, 'PAYMENT_INTENT_CREATED', row.id);
            return row;
        });
    }
    async confirm(a: Actor, rawId: unknown, raw: unknown) {
        const pid = id(rawId), b = obj(raw, ['expectedVersion', 'received']), v = version(b.expectedVersion);
        check(b.received === true, 'RECEIPT_CONFIRMATION_REQUIRED', 'Xác nhận đã nhận tiền thực tế', 400);
        return this.store.write(a.facilityId, async (s) => {
            const p = required(await s.get('payment_intents', pid));
            check(p.createdBy === a.accountId, 'INTENT_ACTOR_MISMATCH', 'Chỉ thu ngân tạo yêu cầu được xác nhận', 403);
            if (p.status === 'SUCCEEDED') {
                const prior = (await s.find('payments', { intentId: pid }, { limit: 1 }))[0];
                return required(prior ?? null, 'PAYMENT_DATA_INCONSISTENT');
            }
            check(p.version === v, 'VERSION_CONFLICT');
            PaymentIntentEntity.assertOpen(p, this.c.now());
            const i = required(await s.get('invoices', p.invoiceId));
            await assertNoPendingRefund(s, i.id);
            await assertNoDiagnosticCancellation(s,i.id);
            const next = changed(InvoiceEntity.pay(i, p.requestedAmount), this.c);
            if (p.reference !== null) {
                check(!(await s.find('payments', { method: p.method, reference: p.reference }, { limit: 1 })).length, 'PAYMENT_REFERENCE_ALREADY_USED');
            }
            const row: Payment = { ...base(a.facilityId, this.c), paymentNo: 'PAY-' + this.c.id(), invoiceId: i.id, intentId: p.id, amount: p.requestedAmount, currency: 'VND', method: p.method, status: 'CONFIRMED', provider: null, providerTransactionId: null, idempotencyKey: p.idempotencyKey, receivedBy: a.accountId, confirmedAt: this.c.now(), note: p.note, reference: p.reference, ...(p.manualCounter===true?{manualCounter:true}:{}), receiptNo:transactionCode('RCT',p.id) };
            await s.insert('payments', row);
            await s.replace('payment_intents', changed({ ...p, status: 'SUCCEEDED' }, this.c), v);
            await s.replace('invoices', next, i.version);
            await enqueue(s, this.c, a.facilityId, 'RABBIT', 'PaymentConfirmed.v1', { eventId: this.c.uuid(), eventType: 'PaymentConfirmed.v1', facilityId: a.facilityId, invoiceId: i.id, paymentId: row.id, amount: row.amount, currency: 'VND', occurredAt: row.confirmedAt });
            await settlement(s, this.c, i, next, row.id);
            await audit(s, a, this.c, 'PAYMENT_CONFIRMED', row.id);
            return row;
        });
    }
    async collectCounter(a: Actor, rawId: unknown, raw: unknown) {
        const b=obj(raw,['expectedVersion','amount','method','idempotencyKey','received']);
        check(b.received===true,'RECEIPT_CONFIRMATION_REQUIRED','Chỉ xác nhận khi đã nhận tiền thực tế',400);
        const intent=await this.createIntent(a,rawId,{expectedVersion:b.expectedVersion,amount:b.amount,method:b.method,idempotencyKey:b.idempotencyKey,note:null,reference:null,manualCounter:true});
        return this.confirm(a,intent.id,{expectedVersion:intent.version,received:true});
    }
    async cancel(a: Actor, rawId: unknown, raw: unknown) { const pid = id(rawId), b = obj(raw, ['expectedVersion']), v = version(b.expectedVersion); return this.store.write(a.facilityId, async (s) => { const p = required(await s.get('payment_intents', pid)); check(p.createdBy === a.accountId, 'INTENT_ACTOR_MISMATCH', 'Sai thu ngân', 403); check(p.version === v && ['CREATED', 'PENDING'].includes(p.status), 'INTENT_STATE_CONFLICT'); const next = changed({ ...p, status: p.expiresAt <= this.c.now() ? 'EXPIRED' as const : 'CANCELLED' as const }, this.c); await s.replace('payment_intents', next, v); await audit(s, a, this.c, 'PAYMENT_INTENT_CANCELLED', pid); return next; }); }
}
