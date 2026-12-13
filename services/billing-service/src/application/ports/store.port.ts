import type { RecordBase } from '../../domain/entities/base.js';
import type { PriceList } from '../../domain/entities/price-list.entity.js';
import type { Charge } from '../../domain/entities/charge.entity.js';
import type { Invoice } from '../../domain/entities/invoice.entity.js';
import type { Payment, PaymentIntent } from '../../domain/entities/payment.entity.js';
import type { Refund } from '../../domain/entities/refund.entity.js';
import type { Discount, Adjustment } from '../../domain/entities/discount.entity.js';
import type { SourceBatch, OutboundEvent, DiagnosticReceipt } from '../dto/contracts.js';
export interface Inbox extends RecordBase {
    eventId: string;
    consumerName: 'billing.charge.v1';
    payloadHash: string;
    batch: SourceBatch;
    status: 'PENDING' | 'PROCESSED' | 'FAILED';
    attempts: number;
    lastError: string | null;
    processedAt: string | null;
    receivedAt: string;
}
export interface Outbox extends RecordBase {
    eventId: string;
    eventType: string;
    target: 'RABBIT' | 'S4';
    payload: OutboundEvent | DiagnosticReceipt;
    status: 'PENDING' | 'PUBLISHED' | 'FAILED' | 'DEAD';
    attempts: number;
    nextAttemptAt: string;
    lastError: string | null;
    leaseUntil: string | null;
    leaseToken: string | null;
    publishedAt: string | null;
}
export interface Audit extends RecordBase {
    actorId: string;
    action: string;
    targetId: string;
    occurredAt: string;
}
export interface DiagnosticCancellationSettlement extends RecordBase {
    sourceId:string;sourceLineId:string;patientId:string;visitId:string;serviceId:string;
    chargeId:string|null;invoiceId:string|null;actorId:string;reason:string;proofHash:string;
    status:'WAITING_REFUND'|'COMPLETED'|'RECONCILIATION_REQUIRED';
    amount:number;requestedAmount:number;refundedAmount:number;lastError:string|null;
}
export interface Tables {
    diagnostic_cancellations:DiagnosticCancellationSettlement;
    price_lists: PriceList;
    charges: Charge;
    invoices: Invoice;
    payment_intents: PaymentIntent;
    payments: Payment;
    refunds: Refund;
    discount_requests: Discount;
    invoice_adjustments: Adjustment;
    inbox_events: Inbox;
    outbox_events: Outbox;
    audit_events: Audit;
}
export type Table = keyof Tables;
export interface ListOptions {
    /** Only issued patient-visible invoices; never used by write paths. */
    patientVisibleInvoices?: true;
    /** Internal, typed query option only for diagnostic inbox rows; batch is transport JSON. */
    diagnosticVisitId?: string;
    limit: number;
    offset?: number;
    from?: string;
    to?: string;
    dateField?: 'createdAt' | 'confirmedAt' | 'completedAt';
    ascending?: boolean;
}
// Scope bắt buộc do UoW giữ. Không cho Application truyền Mongo filter/operator.
export interface BillingSession {
    get<K extends Table>(table: K, id: string): Promise<Tables[K] | null>;
    find<K extends Table>(table: K, where: Partial<Tables[K]>, options: ListOptions): Promise<Tables[K][]>;
    insert<K extends Table>(table: K, row: Tables[K]): Promise<void>;
    replace<K extends Table>(table: K, row: Tables[K], expectedVersion: number): Promise<void>;
}
export interface BillingStore {
    read<T>(facilityId: string, fn: (s: BillingSession) => Promise<T>): Promise<T>;
    write<T>(facilityId: string, fn: (s: BillingSession) => Promise<T>): Promise<T>;
}
export interface ClockIds {
    now(): string;
    id(): string;
    uuid(): string;
    hash(v: unknown): string;
}
export interface OutboxDeliveryPort {
    deliver(row: Outbox): Promise<void>;
}
export interface OutboxQueue {
    claim(now: string, leaseUntil: string, leaseToken: string): Promise<Outbox | null>;
    finish(row: Outbox, ok: boolean, now: string, next: string): Promise<void>;
}
// SHMS Cashier Workspace patch: v1
