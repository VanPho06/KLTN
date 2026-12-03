import { Decimal128, ObjectId, type Document } from 'mongodb';
import type { Table, Tables } from '../../../../application/ports/store.port.js';
import type { BillingDocument } from '../models/documents.js';
const ids = new Set(['facilityId', 'patientId', 'visitId', 'invoiceId', 'chargeId', 'serviceId', 'paymentId', 'intentId', 'priceListId', 'createdBy', 'issuedBy', 'receivedBy', 'requestedBy', 'approvedBy', 'actorId', 'cancellationId', 'diagnosticCancellationId','completedBy']);
const dates = new Set(['createdAt', 'updatedAt', 'issuedAt', 'effectiveFrom', 'effectiveTo', 'pricedAt', 'confirmedAt', 'expiresAt', 'completedAt', 'decidedAt', 'occurredAt', 'processedAt', 'receivedAt', 'nextAttemptAt', 'leaseUntil', 'publishedAt']);
const money = new Set(['price', 'amount', 'unitPrice', 'quantity', 'grossTotal', 'discountTotal', 'adjustmentTotal', 'netTotal', 'collectedAmount', 'refundedAmount', 'balanceDue', 'requestedAmount', 'calculatedAmount', 'value']);
function encode(k: string, v: unknown): unknown {
    if (v === null || v === undefined || k === 'payload' || k === 'batch')
        return v;
    if (ids.has(k) || k === 'id')
        return new ObjectId(String(v));
    if (dates.has(k))
        return new Date(String(v));
    if (money.has(k))
        return Decimal128.fromString(String(v));
    if (Array.isArray(v))
        return v.map(x => encode('', x));
    if (typeof v === 'object')
        return Object.fromEntries(Object.entries(v).map(([key, value]) => [key, encode(key, value)]));
    return v;
}
function decode(k: string, v: unknown): unknown {
    if (v === null || v === undefined || k === 'payload' || k === 'batch')
        return v;
    if (v instanceof ObjectId)
        return v.toHexString();
    if (v instanceof Date)
        return v.toISOString();
    if (v instanceof Decimal128) {
        const n = Number(v.toString());
        if (!Number.isFinite(n) || Math.abs(n) > 1e12 || (k !== 'value' && !Number.isSafeInteger(n)))
            throw new Error('INVALID_STORED_DECIMAL');
        return n;
    }
    if (Array.isArray(v))
        return v.map(x => decode('', x));
    if (typeof v === 'object')
        return Object.fromEntries(Object.entries(v).map(([key, value]) => [key, decode(key, value)]));
    return v;
}
export function toDocument<K extends Table>(table: K, row: Tables[K]): BillingDocument<K> { const d = Object.fromEntries(Object.entries(row).map(([k, v]) => [k === 'id' ? '_id' : k, encode(k, v)])); if (table === 'invoices')
    d.activeBinding = (row as Tables['invoices']).status !== 'CANCELLED'; return d as unknown as BillingDocument<K>; }
export function fromDocument<K extends Table>(_table: K, d: Document): Tables[K] { const row = Object.fromEntries(Object.entries(d).filter(([k]) => k !== 'activeBinding').map(([k, v]) => [k === '_id' ? 'id' : k, decode(k, v)])); return row as unknown as Tables[K]; }
export function toFilter<K extends Table>(where: Partial<Tables[K]>): Document { return Object.fromEntries(Object.entries(where).map(([k, v]) => [k === 'id' ? '_id' : k, encode(k, v)])); }
