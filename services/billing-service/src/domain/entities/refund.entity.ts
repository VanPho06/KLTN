import type { RecordBase } from './base.js';
import { check } from '../errors.js';
import { Money } from '../value-objects/money.vo.js';
export interface Refund extends RecordBase {
    refundNo: string;
    diagnosticCancellationId?: string;
    refundMethod?: import('./base.js').CounterMethod;
    refundTransactionNo?: string;
    completedBy?: string;
    completionNote?: string | null;
    paymentId: string;
    invoiceId: string;
    amount: number;
    currency: 'VND';
    reason: string;
    status: 'REQUESTED' | 'APPROVED' | 'PROCESSING' | 'COMPLETED' | 'REJECTED' | 'FAILED';
    requestedBy: string;
    approvedBy: string | null;
    providerRefundId: null;
    idempotencyKey: string;
    completedAt: string | null;
    decidedAt: string | null;
    completionReference: string | null;
    failureReason: string | null;
}
export class RefundEntity {
    static assertAmount(amount: number, paid: number, reserved: number) { check(Money.of(amount).value > 0 && amount <= paid - reserved, 'REFUND_EXCEEDS_PAYMENT'); }
    static holds(r: Refund): boolean { return ['REQUESTED', 'APPROVED', 'PROCESSING', 'COMPLETED'].includes(r.status); }
    static assertDecision(r: Refund, actorId: string) { check(r.status === 'REQUESTED', 'REFUND_NOT_PENDING'); check(actorId !== r.requestedBy, 'SELF_APPROVAL_FORBIDDEN', 'Người đề nghị không tự duyệt', 403); }
}
