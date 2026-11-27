import { createHmac, timingSafeEqual } from 'node:crypto';
export const RESULT_EVENT_EXCHANGE = 'shms.diagnostics.results.v1';
export const RESULT_EVENT_QUEUE = 'shms.clinical.diagnostic-result-released.v1';
export const RESULT_EVENT_QUARANTINE = RESULT_EVENT_QUEUE + '.quarantine';
export const RESULT_EVENT_TYPE = 'DiagnosticResultReleased.v1' as const;
export interface ReleasedResultEvent {
    eventId: string;
    eventType: typeof RESULT_EVENT_TYPE;
    schemaVersion: 'v1';
    producerService: 'diagnostics-service';
    aggregateType: 'DIAGNOSTIC_RESULT';
    aggregateId: string;
    correlationId: string;
    occurredAt: string;
    payload: {
        facilityId: string;
        orderId: string;
        orderItemId: string;
        visitId: string;
        patientId: string;
        doctorId: string;
        resultId: string;
        resultVersionId: string;
        versionNumber: number;
        resultType: 'LAB' | 'IMAGING';
        releasedAt: string;
        criticalFlag: boolean;
        contentHash: string;
        conclusion: string;
    };
}
const id = /^[a-f0-9]{24}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export function parseReleasedResult(v: unknown): ReleasedResultEvent {
    if (!v || typeof v !== 'object' || Array.isArray(v))
        throw Error('BAD_RESULT_EVENT');
    const e = v as ReleasedResultEvent, p = e.payload;
    if (!e || !p || typeof p !== 'object' || !uuid.test(e.eventId) || e.eventType !== RESULT_EVENT_TYPE || e.schemaVersion !== 'v1' || e.producerService !== 'diagnostics-service' || e.aggregateType !== 'DIAGNOSTIC_RESULT' || e.aggregateId !== p.resultId || ![p.facilityId, p.orderId, p.visitId, p.patientId, p.doctorId, p.resultId, p.resultVersionId].every(s => typeof s === 'string' && id.test(s)) ||
        typeof p.orderItemId !== 'string' || !uuid.test(p.orderItemId) || !Number.isSafeInteger(p.versionNumber) || p.versionNumber < 1 || !['LAB', 'IMAGING'].includes(p.resultType) || typeof p.criticalFlag !== 'boolean' || typeof p.contentHash !== 'string' || !/^[a-f0-9]{64}$/.test(p.contentHash) ||
        typeof p.conclusion !== 'string' || !p.conclusion.trim() || p.conclusion.length > 10000 || ![e.occurredAt, p.releasedAt].every(s => typeof s === 'string' && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s) ||
        typeof e.correlationId !== 'string' || e.correlationId.length > 100)
        throw Error('BAD_RESULT_EVENT');
    return e;
}
export function resultBytes(e: ReleasedResultEvent): Buffer { const bytes = Buffer.from(JSON.stringify(parseReleasedResult(e))); if (bytes.length > 16384)
    throw Error('RESULT_EVENT_TOO_LARGE'); return bytes; }
export function signResultBytes(data: Buffer, key: string): string { if (!/^[a-f0-9]{64}$/i.test(key))
    throw Error('DIAGNOSTIC_RESULT_HMAC_KEY_INVALID'); return createHmac('sha256', Buffer.from(key, 'hex')).update('shms:diagnostic-result:v1\0').update(data).digest('hex'); }
export function decodeResultEvent(data: Buffer, signature: unknown, key: string): ReleasedResultEvent { if (data.length > 16384 || data.length === 0 || typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature))
    throw Error('RESULT_EVENT_SIGNATURE_INVALID'); const expected = signResultBytes(data, key); if (!timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex')))
    throw Error('RESULT_EVENT_SIGNATURE_INVALID'); let raw: unknown; try {
    raw = JSON.parse(data.toString('utf8'));
}
catch {
    throw Error('RESULT_EVENT_JSON_INVALID');
} const parsed = parseReleasedResult(raw); if (!resultBytes(parsed).equals(data))
    throw Error('RESULT_EVENT_NOT_CANONICAL'); return parsed; }
// Acknowledgement is a distinct immutable event, so S3 can fail closed for
// critical results until the ordering doctor has acknowledged the current version.
export const RESULT_ACK_TYPE = 'DiagnosticResultAcknowledged.v1' as const;
export interface AcknowledgedResultEvent {
    eventId: string;
    eventType: typeof RESULT_ACK_TYPE;
    schemaVersion: 'v1';
    producerService: 'diagnostics-service';
    aggregateType: 'DIAGNOSTIC_RESULT';
    aggregateId: string;
    correlationId: string;
    occurredAt: string;
    payload: {
        facilityId: string;
        orderId: string;
        orderItemId: string;
        visitId: string;
        patientId: string;
        doctorId: string;
        resultId: string;
        versionNumber: number;
        acknowledgedAt: string;
    };
}
export type DiagnosticResultEvent = ReleasedResultEvent | AcknowledgedResultEvent;
export function parseAcknowledgedResult(input: unknown): AcknowledgedResultEvent {
    if (!input || typeof input !== 'object' || Array.isArray(input))
        throw Error('BAD_RESULT_ACK');
    const e = input as AcknowledgedResultEvent, p = e.payload;
    if (!p || e.eventType !== RESULT_ACK_TYPE || e.schemaVersion !== 'v1' || e.producerService !== 'diagnostics-service' || e.aggregateType !== 'DIAGNOSTIC_RESULT' ||
        !uuid.test(e.eventId) || e.aggregateId !== p.resultId || ![p.facilityId, p.orderId, p.visitId, p.patientId, p.doctorId, p.resultId].every(v => typeof v === 'string' && id.test(v)) ||
        !uuid.test(p.orderItemId) || !Number.isSafeInteger(p.versionNumber) || p.versionNumber < 1 ||
        typeof e.correlationId !== 'string' || e.correlationId.length > 100 ||
        [e.occurredAt, p.acknowledgedAt].some(t => typeof t !== 'string' || !Number.isFinite(Date.parse(t)) || new Date(t).toISOString() !== t))
        throw Error('BAD_RESULT_ACK');
    return e;
}
export function resultEventBytes(event: DiagnosticResultEvent): Buffer {
    const raw = event.eventType === RESULT_ACK_TYPE ? parseAcknowledgedResult(event) : parseReleasedResult(event);
    const bytes = Buffer.from(JSON.stringify(raw));
    if (bytes.length < 1 || bytes.length > 16384)
        throw Error('RESULT_EVENT_TOO_LARGE');
    return bytes;
}
export function decodeAnyResultEvent(data: Buffer, signature: unknown, key: string): DiagnosticResultEvent {
    if (data.length === 0 || data.length > 16384 || typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature))
        throw Error('RESULT_EVENT_SIGNATURE_INVALID');
    const expected = signResultBytes(data, key);
    if (!timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex')))
        throw Error('RESULT_EVENT_SIGNATURE_INVALID');
    let value: unknown;
    try {
        value = JSON.parse(data.toString('utf8'));
    }
    catch {
        throw Error('RESULT_EVENT_JSON_INVALID');
    }
    const type = (value as {
        eventType?: unknown;
    })?.eventType;
    const parsed = type === RESULT_ACK_TYPE ? parseAcknowledgedResult(value) : type === RESULT_EVENT_TYPE ? parseReleasedResult(value) : (() => { throw Error('BAD_RESULT_EVENT_TYPE'); })();
    if (!resultEventBytes(parsed).equals(data))
        throw Error('RESULT_EVENT_NOT_CANONICAL');
    return parsed;
}
