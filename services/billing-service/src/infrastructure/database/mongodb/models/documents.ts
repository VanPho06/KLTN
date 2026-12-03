import type { ObjectId, Decimal128 } from 'mongodb';
import type { Table, Tables } from '../../../../application/ports/store.port.js';
// Persistence shape is separate from domain. IDs, timestamps and money have explicit BSON types.
type IdField = 'facilityId' | 'patientId' | 'visitId' | 'invoiceId' | 'chargeId' | 'serviceId' | 'paymentId' | 'intentId' | 'priceListId' | 'createdBy' | 'issuedBy' | 'receivedBy' | 'requestedBy' | 'approvedBy' | 'actorId' | 'sourceId' | 'cancellationId' | 'diagnosticCancellationId' | 'completedBy';
type DateField = 'createdAt' | 'updatedAt' | 'issuedAt' | 'effectiveFrom' | 'effectiveTo' | 'pricedAt' | 'confirmedAt' | 'expiresAt' | 'completedAt' | 'decidedAt' | 'occurredAt' | 'processedAt' | 'receivedAt' | 'nextAttemptAt' | 'leaseUntil' | 'publishedAt';
type MoneyField = 'price' | 'amount' | 'unitPrice' | 'quantity' | 'grossTotal' | 'discountTotal' | 'adjustmentTotal' | 'netTotal' | 'collectedAmount' | 'refundedAmount' | 'balanceDue' | 'requestedAmount' | 'calculatedAmount' | 'value';
// sourceId is intentionally opaque (string), including diagnostic order/visit IDs. Embedded event payload is transport JSON.
type Convert<K, V> = K extends 'payload' | 'batch' ? V : V extends null ? null : K extends Exclude<IdField, 'sourceId'> ? ObjectId : K extends DateField ? Date : K extends MoneyField ? Decimal128 : V extends readonly (infer U)[] ? Convert<'', U>[] : V extends object ? {
    [P in keyof V]: Convert<P, V[P]>;
} : V;
export type BillingDocument<K extends Table> = {
    _id: ObjectId;
} & {
    [P in Exclude<keyof Tables[K], 'id'>]: Convert<P, Tables[K][P]>;
};
export interface FacilityGuardDocument {
    _id: ObjectId;
    version: number;
    updatedAt: Date;
}
export type PriceListDocument = BillingDocument<'price_lists'>;
export type ChargeDocument = BillingDocument<'charges'>;
export type InvoiceDocument = BillingDocument<'invoices'> & {
    activeBinding: boolean;
};
export type PaymentIntentDocument = BillingDocument<'payment_intents'>;
export type PaymentDocument = BillingDocument<'payments'>;
export type RefundDocument = BillingDocument<'refunds'>;
export type DiscountDocument = BillingDocument<'discount_requests'>;
export type AdjustmentDocument = BillingDocument<'invoice_adjustments'>;
