import type { SourceType } from '../../domain/entities/base.js';
export const permissions = ['bil.price.read', 'bil.price.manage', 'bil.charge.read', 'bil.charge.create', 'bil.invoice.read', 'bil.invoice.manage', 'bil.payment.collect', 'bil.discount.request', 'bil.discount.approve', 'bil.refund.request', 'bil.refund.approve', 'bil.refund.complete', 'bil.adjustment.apply', 'bil.report.read', 'bil.integration.manage'] as const;
export type Permission = typeof permissions[number];
export interface Actor {
    accountId: string;
    staffId: string;
    facilityId: string;
    permission: Permission;
}
export interface ServiceRef {
    id: string;
    facilityId: string;
    name: string;
    status: string;
    serviceType: string;
}
export interface VisitRef {
    id: string;
    facilityId: string;
    patientId: string;
    serviceId: string;
    status: string;
    mode: string;
    checkedInAt: string;
    description: string;
}
export interface SourceBatch {
    sourcePayloadHash?: string;
    correlationId?: string;
    eventId: string;
    facilityId: string;
    patientId: string;
    visitId: string;
    sourceType: SourceType;
    sourceId: string;
    createdBy: string;
    occurredAt: string;
    items: {
        sourceLineId: string | null;
        serviceId: string;
        description: string;
        quantity: number;
    }[];
}
export interface OutboundEvent {
    eventId: string;
    eventType: 'PaymentConfirmed.v1' | 'RefundCompleted.v1' | 'InvoiceSettled.v1';
    facilityId: string;
    invoiceId: string;
    paymentId?: string;
    refundId?: string;
    amount: number;
    currency: 'VND';
    occurredAt: string;
}
export interface DiagnosticReceipt {
    facilityId: string;
    orderId: string;
    orderItemId: string;
    paymentId: string;
    confirmedAt: string;
}
