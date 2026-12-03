import type { RecordBase } from './base.js';
import type { Invoice } from './invoice.entity.js';
import { Money } from '../value-objects/money.vo.js';
import { check } from '../errors.js';
export interface Discount extends RecordBase {
    invoiceId: string;
    discountType: 'FIXED' | 'PERCENT';
    value: number;
    calculatedAmount: number;
    reason: string;
    status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'APPLIED';
    requestedBy: string;
    approvedBy: string | null;
    decidedAt: string | null;
    idempotencyKey: string;
}
export interface Adjustment extends RecordBase {
    adjustmentNo?: string;
    invoiceId: string;
    adjustmentType: 'DEBIT' | 'CREDIT';
    amount: number;
    reason: string;
    sourceType: 'MANUAL' | 'DIAGNOSTIC_CANCELLATION';
    diagnosticCancellationId?: string;
    sourceId: null;
    createdBy: string;
    approvedBy: string;
    status: 'APPLIED';
    occurredAt: string;
    idempotencyKey: string;
}
export class DiscountEntity {
    static calculate(d: Pick<Discount, 'discountType' | 'value'>, i: Invoice): number { const n = d.discountType === 'FIXED' ? Money.of(d.value).value : Money.of(i.grossTotal).percent(Math.round(d.value * 100)).value; check(n > 0 && n <= i.netTotal, 'INVALID_DISCOUNT'); return n; }
    static assertDecision(d: Discount, actorId: string) { check(d.status === 'PENDING', 'DISCOUNT_NOT_PENDING'); check(d.requestedBy !== actorId, 'SELF_APPROVAL_FORBIDDEN', 'Người đề nghị không tự duyệt', 403); }
}
