import { check } from '../../domain/errors.js';
import type { RecordBase } from '../../domain/entities/base.js';
import type { Actor, OutboundEvent, DiagnosticReceipt } from '../dto/contracts.js';
import type { BillingSession, ClockIds, Outbox } from '../ports/store.port.js';
import type { Invoice } from '../../domain/entities/invoice.entity.js';
export function base(facilityId: string, c: ClockIds): RecordBase { const now = c.now(); return { id: c.id(), facilityId, createdAt: now, updatedAt: now, version: 0 }; }
export function changed<T extends RecordBase>(row: T, c: ClockIds): T { return { ...row, version: row.version + 1, updatedAt: c.now() }; }
export function required<T>(row: T | null, code = 'NOT_FOUND'): T { check(row !== null, code, 'Không tìm thấy dữ liệu', 404); return row; }
export async function audit(s: BillingSession, a: Actor, c: ClockIds, action: string, targetId: string) { await s.insert('audit_events', { ...base(a.facilityId, c), actorId: a.accountId, action, targetId, occurredAt: c.now() }); }
export async function enqueue(s: BillingSession, c: ClockIds, facilityId: string, target: Outbox['target'], eventType: string, payload: OutboundEvent | DiagnosticReceipt) { const row: Outbox = { ...base(facilityId, c), eventId: target === 'RABBIT' && 'eventId' in payload ? payload.eventId : c.uuid(), eventType, target, payload, status: 'PENDING', attempts: 0, nextAttemptAt: c.now(), lastError: null, leaseUntil: null, leaseToken: null, publishedAt: null }; await s.insert('outbox_events', row); }
// Only actual positive collection fully settling a diagnostic invoice is authorized to unlock S4.
export async function settlement(s: BillingSession, c: ClockIds, before: Invoice, after: Invoice, paymentId: string | null) {
    if (before.status === 'PAID' || after.status !== 'PAID')
        return;
    const ds = after.items.filter(i => i.sourceType === 'DIAGNOSTIC'&&!after.diagnosticCredits?.some(c=>c.chargeId===i.chargeId));
    if (ds.length) {
        check(paymentId !== null, 'DIAGNOSTIC_SETTLEMENT_REQUIRES_PAYMENT', 'CLS phải được tất toán qua thao tác thu tiền');
        for (const i of ds) {
            check(i.sourceLineId !== null, 'INVALID_DIAGNOSTIC_SOURCE');
            await enqueue(s, c, after.facilityId, 'S4', 'DiagnosticPaymentConfirmed.v1', { facilityId: after.facilityId, orderId: i.sourceId, orderItemId: i.sourceLineId, paymentId, confirmedAt: c.now() });
        }
    }
    await enqueue(s, c, after.facilityId, 'RABBIT', 'InvoiceSettled.v1', { eventId: c.uuid(), eventType: 'InvoiceSettled.v1', facilityId: after.facilityId, invoiceId: after.id, amount: after.netTotal, currency: 'VND', occurredAt: c.now(), ...(paymentId ? { paymentId } : {}) });
}
