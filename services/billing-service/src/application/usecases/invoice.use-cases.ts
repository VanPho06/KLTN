import type { Actor } from '../dto/contracts.js';
import type { BillingStore, ClockIds, BillingSession } from '../ports/store.port.js';
import type { Invoice } from '../../domain/entities/invoice.entity.js';
import type { Charge } from '../../domain/entities/charge.entity.js';
import { InvoiceEntity } from '../../domain/entities/invoice.entity.js';
import { ChargeEntity } from '../../domain/entities/charge.entity.js';
import { check } from '../../domain/errors.js';
import { obj, id, ids, version, key, positive } from '../validation/input.js';
import { audit, base, changed, required, settlement } from './common.js';
export async function assertNoOpenIntent(s: BillingSession, invoiceId: string, now: string) { const rows = await s.find('payment_intents', { invoiceId }, { limit: 10001 }); check(rows.length <= 10000, 'INTENT_SCAN_LIMIT'); check(!rows.some(i => ['CREATED', 'PENDING'].includes(i.status) && i.expiresAt > now), 'PAYMENT_INTENT_OPEN', 'Hãy hủy yêu cầu thanh toán đang mở trước khi thay đổi hóa đơn'); }
export async function assertNoPendingRefund(s: BillingSession, invoiceId: string) { const rows = await s.find('refunds', { invoiceId }, { limit: 10001 }); check(rows.length <= 10000, 'REFUND_SCAN_LIMIT'); check(!rows.some(r => ['REQUESTED', 'APPROVED', 'PROCESSING'].includes(r.status)), 'REFUND_PENDING', 'Giải quyết yêu cầu hoàn tiền trước khi tiếp tục thu hoặc điều chỉnh'); }
export class InvoiceUseCases {
    constructor(private readonly store: BillingStore, private readonly c: ClockIds) { }
    async prepareCounterCheckout(a:Actor,raw:unknown){
        const b=obj(raw,['chargeIds','amount','method','idempotencyKey','received']);
        check(b.received===true,'RECEIPT_CONFIRMATION_REQUIRED','Chỉ xác nhận khi đã thực nhận tiền',400);
        const chargeIds=ids(b.chargeIds,500),amount=positive(b.amount),k=key(b.idempotencyKey),method=b.method;
        check(method==='CASH'||method==='CARD'||method==='BANK_TRANSFER','PAYMENT_METHOD_UNSUPPORTED','Phương thức không hợp lệ',400);
        const hash=this.c.hash({actorId:a.accountId,chargeIds:[...chargeIds].sort(),amount,method});
        const invoice=await this.create(a,{chargeIds,issueNow:true},{key:k,hash,amount});
        // A retry before intent creation must not silently adopt a later invoice version.
        return {invoice,amount,method,idempotencyKey:k,expectedVersion:1};
    }
    async create(a: Actor, raw: unknown, checkout?:{key:string;hash:string;amount:number}) {
        const b = obj(raw, ['chargeIds', 'issueNow']);
        check(b.issueNow === undefined || typeof b.issueNow === 'boolean', 'INVALID_INPUT', 'issueNow phải là boolean', 400);
        const chargeIds = ids(b.chargeIds, 500);
        return this.store.write(a.facilityId, async (s) => {
            if(checkout){const prior=(await s.find('invoices',{counterCheckoutKey:checkout.key},{limit:1}))[0];if(prior){check(prior.counterCheckoutHash===checkout.hash&&prior.issuedBy===a.accountId,'IDEMPOTENCY_CONFLICT');return prior;}}
            const charges: Charge[] = [];
            for (const chargeId of chargeIds)
                charges.push(required(await s.get('charges', chargeId), 'CHARGE_NOT_FOUND'));
            const first = charges[0]!;
            for (const ch of charges) {
                ChargeEntity.assertBillable(ch);
                const cancellation=(await s.find('diagnostic_cancellations',{chargeId:ch.id},{limit:1}))[0];
                check(!cancellation,'DIAGNOSTIC_CANCELLATION_LOCKED','Dịch vụ đang hoặc đã hủy');
                check(ch.patientId === first.patientId && ch.visitId === first.visitId, 'MIXED_PATIENT_OR_VISIT');
            }
            const items = charges.map(ch => ({ itemId: this.c.uuid(), chargeId: ch.id, descriptionSnapshot: ch.descriptionSnapshot, quantity: ch.quantity, unitPrice: ch.unitPrice, amount: ch.amount, sourceType: ch.sourceType, sourceId: ch.sourceId, sourceLineId: ch.sourceLineId, serviceId: ch.serviceId }));
            const baseRow = base(a.facilityId, this.c);
            const draft: Invoice = InvoiceEntity.recalculate({ ...baseRow, invoiceNo: 'INV-' + baseRow.id, patientId: first.patientId, visitId: first.visitId, items, grossTotal: 0, discountTotal: 0, adjustmentTotal: 0, netTotal: 0, collectedAmount: 0, refundedAmount: 0, balanceDue: 0, currency: 'VND', status: 'DRAFT', issuedAt: null, issuedBy: null,...(checkout?{counterCheckoutKey:checkout.key,counterCheckoutHash:checkout.hash}:{}) });
            if(checkout)check(checkout.amount<=draft.netTotal,'PAYMENT_EXCEEDS_BALANCE','Số tiền vượt tổng dịch vụ');
            // Atomic issue option; keep legacy draft path and all settlement invariants.
            const row = b.issueNow === true ? changed(InvoiceEntity.recalculate({ ...draft, status: 'ISSUED', issuedAt: this.c.now(), issuedBy: a.accountId }), this.c) : draft;
            await s.insert('invoices', row);
            for (const ch of charges)
                await s.replace('charges', changed({ ...ch, invoiceId: row.id, status: 'INVOICED' }, this.c), ch.version);
            await audit(s, a, this.c, 'INVOICE_CREATED', row.id);
            if (b.issueNow === true) {
                await settlement(s, this.c, draft, row, null);
                await audit(s, a, this.c, 'INVOICE_ISSUED', row.id);
            }
            return row;
        });
    }
    async issue(a: Actor, rawId: unknown, raw: unknown) { const iid = id(rawId), b = obj(raw, ['expectedVersion']), v = version(b.expectedVersion); return this.store.write(a.facilityId, async (s) => { const i = required(await s.get('invoices', iid)); InvoiceEntity.assertVersion(i, v); check(!i.diagnosticCancellation && i.status === 'DRAFT', 'INVOICE_NOT_DRAFT'); const next = changed(InvoiceEntity.recalculate({ ...i, status: 'ISSUED', issuedAt: this.c.now(), issuedBy: a.accountId }), this.c); await s.replace('invoices', next, v); await settlement(s, this.c, i, next, null); await audit(s, a, this.c, 'INVOICE_ISSUED', iid); return next; }); }
    // Cancel DRAFT only; keep charge assignment to avoid reusing/corrupting issued items. No cancellation of issued financial documents.
    async cancel(a: Actor, rawId: unknown, raw: unknown) {
        const iid = id(rawId), b = obj(raw, ['expectedVersion']), v = version(b.expectedVersion);
        return this.store.write(a.facilityId, async (s) => {
            const i = required(await s.get('invoices', iid));
            InvoiceEntity.assertVersion(i, v);
            check(!i.diagnosticCancellation && i.status === 'DRAFT', 'INVOICE_NOT_DRAFT');
            check(i.discountTotal === 0 && i.adjustmentTotal === 0, 'INVOICE_HAS_DECISIONS');
            const discounts = await s.find('discount_requests', { invoiceId: iid, status: 'PENDING' }, { limit: 1 });
            check(!discounts.length, 'DISCOUNT_PENDING');
            // Keep original item snapshots; unique partial index excludes CANCELLED by activeBinding flag in persistence.
            const next = changed({ ...i, status: 'CANCELLED' as const }, this.c);
            await s.replace('invoices', next, v);
            for (const item of i.items) {
                const ch = required(await s.get('charges', item.chargeId));
                check(ch.invoiceId === i.id && ch.status === 'INVOICED', 'CHARGE_BINDING_CONFLICT');
                await s.replace('charges', changed({ ...ch, invoiceId: null, status: 'ACTIVE' }, this.c), ch.version);
            }
            await audit(s, a, this.c, 'INVOICE_CANCELLED', iid);
            return next;
        });
    }
}
// SHMS Cashier Workspace patch: v1
