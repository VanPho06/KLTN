import type { Actor } from '../dto/contracts.js';
import type { BillingStore, ClockIds } from '../ports/store.port.js';
import { DiscountEntity, type Discount, type Adjustment } from '../../domain/entities/discount.entity.js';
import { InvoiceEntity } from '../../domain/entities/invoice.entity.js';
import { Money } from '../../domain/value-objects/money.vo.js';
import { check } from '../../domain/errors.js';
import { obj, id, key, reason, version, positive, decision } from '../validation/input.js';
import { audit, base, changed, required, settlement } from './common.js';
import { assertNoOpenIntent, assertNoPendingRefund } from './invoice.use-cases.js';
export class DiscountUseCases {
    constructor(private readonly store: BillingStore, private readonly c: ClockIds) { }
    async request(a: Actor, rawId: unknown, raw: unknown) {
        const iid = id(rawId), b = obj(raw, ['discountType', 'value', 'reason', 'idempotencyKey']), k = key(b.idempotencyKey), why = reason(b.reason), type = b.discountType;
        check(type === 'FIXED' || type === 'PERCENT', 'INVALID_DISCOUNT_TYPE', 'Loại giảm không hợp lệ', 400);
        let value: number;
        if (type === 'FIXED')
            value = positive(b.value);
        else {
            check(typeof b.value === 'number' && Number.isFinite(b.value) && b.value > 0 && b.value <= 100 && Math.abs(b.value * 100 - Math.round(b.value * 100)) < 1e-8, 'INVALID_PERCENT', 'Tối đa 2 chữ số thập phân', 400);
            value = b.value;
        }
        return this.store.write(a.facilityId, async (s) => { const prior = (await s.find('discount_requests', { idempotencyKey: k }, { limit: 1 }))[0]; if (prior) {
            check(prior.invoiceId === iid && prior.discountType === type && prior.value === value && prior.reason === why && prior.requestedBy === a.accountId, 'IDEMPOTENCY_CONFLICT');
            return prior;
        } const i = required(await s.get('invoices', iid)); InvoiceEntity.assertAdjustable(i); const calculatedAmount = DiscountEntity.calculate({ discountType: type, value }, i); const row: Discount = { ...base(a.facilityId, this.c), invoiceId: iid, discountType: type, value, calculatedAmount, reason: why, status: 'PENDING', requestedBy: a.accountId, approvedBy: null, decidedAt: null, idempotencyKey: k }; await s.insert('discount_requests', row); await audit(s, a, this.c, 'DISCOUNT_REQUESTED', row.id); return row; });
    }
    async decide(a: Actor, rawId: unknown, raw: unknown) {
        const did = id(rawId), b = obj(raw, ['expectedVersion', 'approve']), v = version(b.expectedVersion), approve = decision(b.approve);
        return this.store.write(a.facilityId, async (s) => {
            const d = required(await s.get('discount_requests', did));
            check(d.version === v, 'VERSION_CONFLICT');
            DiscountEntity.assertDecision(d, a.accountId);
            const i = required(await s.get('invoices', d.invoiceId));
            let calculatedAmount = d.calculatedAmount;
            if (approve) {
                InvoiceEntity.assertAdjustable(i);
                await assertNoOpenIntent(s, i.id, this.c.now());
                await assertNoPendingRefund(s, i.id);
                calculatedAmount = DiscountEntity.calculate(d, i);
                const next = changed(InvoiceEntity.recalculate({ ...i, discountTotal: Money.sum([i.discountTotal, calculatedAmount]).value }), this.c);
                await s.replace('invoices', next, i.version);
                await settlement(s, this.c, i, next, null);
            }
            const next = changed({ ...d, calculatedAmount, status: approve ? 'APPLIED' as const : 'REJECTED' as const, approvedBy: a.accountId, decidedAt: this.c.now() }, this.c);
            await s.replace('discount_requests', next, v);
            await audit(s, a, this.c, approve ? 'DISCOUNT_APPROVED_AND_APPLIED' : 'DISCOUNT_REJECTED', did);
            return next;
        });
    }
    async adjust(a: Actor, rawId: unknown, raw: unknown) { const iid = id(rawId), b = obj(raw, ['expectedVersion', 'adjustmentType', 'amount', 'reason', 'idempotencyKey']), v = version(b.expectedVersion), k = key(b.idempotencyKey), why = reason(b.reason), type = b.adjustmentType; check(type === 'DEBIT' || type === 'CREDIT', 'INVALID_ADJUSTMENT_TYPE', 'Chỉ DEBIT hoặc CREDIT', 400); const n = positive(b.amount) * (type === 'DEBIT' ? 1 : -1); return this.store.write(a.facilityId, async (s) => { const prior = (await s.find('invoice_adjustments', { idempotencyKey: k }, { limit: 1 }))[0]; if (prior) {
        check(prior.invoiceId === iid && prior.amount === n && prior.adjustmentType === type && prior.reason === why && prior.createdBy === a.accountId, 'IDEMPOTENCY_CONFLICT');
        return prior;
    } const i = required(await s.get('invoices', iid)); InvoiceEntity.assertVersion(i, v); InvoiceEntity.assertAdjustable(i); check(i.status !== 'DRAFT', 'INVOICE_NOT_ISSUED'); await assertNoOpenIntent(s, iid, this.c.now()); await assertNoPendingRefund(s, iid); const next = changed(InvoiceEntity.recalculate({ ...i, adjustmentTotal: Money.sum([i.adjustmentTotal, n], true).value }), this.c); const row: Adjustment = { ...base(a.facilityId, this.c), adjustmentNo:'ADJ-'+this.c.id(), invoiceId: iid, adjustmentType: type, amount: n, reason: why, sourceType: 'MANUAL', sourceId: null, createdBy: a.accountId, approvedBy: a.accountId, status: 'APPLIED', occurredAt: this.c.now(), idempotencyKey: k }; await s.insert('invoice_adjustments', row); await s.replace('invoices', next, v); await settlement(s, this.c, i, next, null); await audit(s, a, this.c, 'INVOICE_ADJUSTMENT_APPLIED', row.id); return row; }); }
}
