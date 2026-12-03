import type { RecordBase, CounterMethod } from './base.js';
import { Money } from '../value-objects/money.vo.js';
import { check } from '../errors.js';
export interface PaymentIntent extends RecordBase {
    intentCode: string;
    invoiceId: string;
    idempotencyKey: string;
    requestedAmount: number;
    currency: 'VND';
    method: CounterMethod;
    provider: null;
    providerRef: null;
    status: 'CREATED' | 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'EXPIRED' | 'CANCELLED';
    expiresAt: string;
    failureCode: string | null;
    createdBy: string;
    note: string | null;
    reference: string | null;
    manualCounter?: boolean;
}
export interface Payment extends RecordBase {
    paymentNo: string;
    receiptNo?: string;
    invoiceId: string;
    intentId: string;
    amount: number;
    currency: 'VND';
    method: CounterMethod;
    status: 'CONFIRMED';
    provider: null;
    providerTransactionId: null;
    idempotencyKey: string;
    receivedBy: string;
    confirmedAt: string;
    note: string | null;
    reference: string | null;
    manualCounter?: boolean;
}
export class PaymentIntentEntity {
    static assertOpen(i: PaymentIntent, at: string) { check(i.status === 'CREATED' || i.status === 'PENDING', 'INTENT_NOT_OPEN'); check(at < i.expiresAt, 'INTENT_EXPIRED'); }
    static assertAvailable(requested: number, balance: number, reserved: number) { check(Money.of(requested).value > 0 && requested <= balance - reserved, 'PAYMENT_EXCEEDS_AVAILABLE', 'Số tiền vượt số dư chưa giữ chỗ'); }
}
