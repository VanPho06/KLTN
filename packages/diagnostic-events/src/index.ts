import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
export const DIAGNOSTIC_EVENT_TYPE = 'DiagnosticOrderIssued.v1' as const;
export const DIAGNOSTIC_CONSUMER = 'diagnostics.order-intake.v1' as const;
export const MAX_DIAGNOSTIC_EVENT_BYTES = 262144;
export interface DiagnosticOrderItem {
  itemId: string;
  serviceId: string;
  priority: 'ROUTINE' | 'URGENT';
  clinicalIndication: string;
  serviceSnapshot: {
    serviceCode: string;
    name: string;
    serviceType: 'LAB' | 'IMAGING';
    version: number;
    source: 'S2';
  };
}
export interface DiagnosticOrderSnapshot {
  orderId: string;
  orderNo: string;
  facilityId: string;
  visitId: string;
  patientId: string;
  clinicalRecordId: string;
  doctorId: string;
  actorAccountId: string;
  sourceDraftId: string;
  sourceDraftVersion: number;
  recordVersionAtIssue: number;
  visitVersionAtIssue: number;
  issuedAt: string;
  items: DiagnosticOrderItem[];
}
export interface DiagnosticOrderIssued {
  eventId: string;
  eventType: typeof DIAGNOSTIC_EVENT_TYPE;
  schemaVersion: 'v1';
  producerService: 'clinical-service';
  aggregateType: 'DIAGNOSTIC_ORDER';
  aggregateId: string;
  correlationId: string;
  occurredAt: string;
  payload: DiagnosticOrderSnapshot & { contentHash: string };
}
export class InvalidDiagnosticEvent extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'InvalidDiagnosticEvent';
  }
}
function fail(): never {
  throw new InvalidDiagnosticEvent('INVALID_DIAGNOSTIC_CONTRACT');
}
function object(v: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return fail();
  const o = v as Record<string, unknown>;
  if (Object.keys(o).length !== keys.length || keys.some((k) => !Object.hasOwn(o, k)))
    return fail();
  return o;
}
function match(v: unknown, re: RegExp): string {
  if (typeof v !== 'string' || !re.test(v)) return fail();
  return v;
}
function text(v: unknown, max: number): string {
  if (
    typeof v !== 'string' ||
    !v.trim() ||
    v !== v.trim() ||
    v.length > max ||
    /[\u0000-\u001f\u007f]/.test(v)
  )
    return fail();
  return v;
}
function id(v: unknown) {
  return match(v, /^[a-f0-9]{24}$/);
}
export function isDiagnosticEventId(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
  );
}
function uuid(v: unknown) {
  if (!isDiagnosticEventId(v)) return fail();
  return v;
}
function int(v: unknown, min = 0) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > 2147483647)
    return fail();
  return v;
}
function timestamp(v: unknown) {
  if (
    typeof v !== 'string' ||
    !Number.isFinite(Date.parse(v)) ||
    new Date(v).toISOString() !== v
  )
    return fail();
  return v;
}
export const SNAPSHOT_KEYS = [
  'orderId',
  'orderNo',
  'facilityId',
  'visitId',
  'patientId',
  'clinicalRecordId',
  'doctorId',
  'actorAccountId',
  'sourceDraftId',
  'sourceDraftVersion',
  'recordVersionAtIssue',
  'visitVersionAtIssue',
  'issuedAt',
  'items',
] as const;
export function parseDiagnosticSnapshot(input: unknown): DiagnosticOrderSnapshot {
  const s = object(input, SNAPSHOT_KEYS);
  if (!Array.isArray(s.items) || !s.items.length || s.items.length > 50) return fail();
  const seenItems = new Set<string>(),
    seenServices = new Set<string>();
  const items: DiagnosticOrderItem[] = s.items.map((raw) => {
    const i = object(raw, [
      'itemId',
      'serviceId',
      'priority',
      'clinicalIndication',
      'serviceSnapshot',
    ]);
    const t = object(i.serviceSnapshot, [
      'serviceCode',
      'name',
      'serviceType',
      'version',
      'source',
    ]);
    if (
      (i.priority !== 'ROUTINE' && i.priority !== 'URGENT') ||
      (t.serviceType !== 'LAB' && t.serviceType !== 'IMAGING') ||
      t.source !== 'S2'
    )
      return fail();
    const itemId = uuid(i.itemId),
      serviceId = id(i.serviceId);
    if (seenItems.has(itemId) || seenServices.has(serviceId)) return fail();
    seenItems.add(itemId);
    seenServices.add(serviceId);
    return {
      itemId,
      serviceId,
      priority: i.priority,
      clinicalIndication: text(i.clinicalIndication, 1000),
      serviceSnapshot: {
        serviceCode: match(t.serviceCode, /^[A-Z0-9][A-Z0-9_-]{0,39}$/),
        name: text(t.name, 200),
        serviceType: t.serviceType,
        version: int(t.version),
        source: 'S2',
      },
    };
  });
  const orderId = id(s.orderId),
    orderNo = match(s.orderNo, /^CLS-[A-F0-9]{24}$/);
  if (orderNo !== `CLS-${orderId.toUpperCase()}`) return fail();
  return {
    orderId,
    orderNo,
    facilityId: id(s.facilityId),
    visitId: id(s.visitId),
    patientId: id(s.patientId),
    clinicalRecordId: id(s.clinicalRecordId),
    doctorId: id(s.doctorId),
    actorAccountId: id(s.actorAccountId),
    sourceDraftId: id(s.sourceDraftId),
    sourceDraftVersion: int(s.sourceDraftVersion),
    recordVersionAtIssue: int(s.recordVersionAtIssue, 1),
    visitVersionAtIssue: int(s.visitVersionAtIssue),
    issuedAt: timestamp(s.issuedAt),
    items,
  };
}
export function diagnosticContentHash(snapshot: DiagnosticOrderSnapshot) {
  return createHash('sha256')
    .update(JSON.stringify(parseDiagnosticSnapshot(snapshot)))
    .digest('hex');
}
export function parseDiagnosticEvent(input: unknown): DiagnosticOrderIssued {
  const e = object(input, [
    'eventId',
    'eventType',
    'schemaVersion',
    'producerService',
    'aggregateType',
    'aggregateId',
    'correlationId',
    'occurredAt',
    'payload',
  ]);
  const p = object(e.payload, [...SNAPSHOT_KEYS, 'contentHash']),
    { contentHash, ...raw } = p,
    s = parseDiagnosticSnapshot(raw);
  if (
    e.eventType !== DIAGNOSTIC_EVENT_TYPE ||
    e.schemaVersion !== 'v1' ||
    e.producerService !== 'clinical-service' ||
    e.aggregateType !== 'DIAGNOSTIC_ORDER' ||
    e.aggregateId !== s.orderId ||
    e.occurredAt !== s.issuedAt ||
    contentHash !== diagnosticContentHash(s)
  )
    return fail();
  return {
    eventId: uuid(e.eventId),
    eventType: DIAGNOSTIC_EVENT_TYPE,
    schemaVersion: 'v1',
    producerService: 'clinical-service',
    aggregateType: 'DIAGNOSTIC_ORDER',
    aggregateId: s.orderId,
    correlationId: match(e.correlationId, /^[A-Za-z0-9._:-]{1,100}$/),
    occurredAt: timestamp(e.occurredAt),
    payload: { ...s, contentHash: contentHash as string },
  };
}
export function diagnosticEventBytes(e: DiagnosticOrderIssued): Buffer {
  const b = Buffer.from(JSON.stringify(parseDiagnosticEvent(e)), 'utf8');
  if (b.length > MAX_DIAGNOSTIC_EVENT_BYTES)
    throw new InvalidDiagnosticEvent('DIAGNOSTIC_EVENT_TOO_LARGE');
  return b;
}
export function diagnosticEventHash(e: DiagnosticOrderIssued) {
  return createHash('sha256').update(diagnosticEventBytes(e)).digest('hex');
}
export function readDiagnosticKey(value: string | undefined) {
  if (!value || !/^[a-f0-9]{64}$/i.test(value))
    throw Error('DIAGNOSTIC_EVENT_HMAC_KEY cần 64 ký tự hex');
  return Buffer.from(value, 'hex');
}
export function signDiagnosticBytes(bytes: Buffer, key: Buffer) {
  return createHmac('sha256', key)
    .update('shms:diagnostic-order:v1\0')
    .update(bytes)
    .digest('hex');
}
export function decodeDiagnosticEvent(
  bytes: Buffer,
  signature: unknown,
  key: Buffer,
): DiagnosticOrderIssued {
  if (!bytes.length || bytes.length > MAX_DIAGNOSTIC_EVENT_BYTES)
    throw new InvalidDiagnosticEvent('DIAGNOSTIC_EVENT_SIZE_INVALID');
  if (
    typeof signature !== 'string' ||
    !/^[a-f0-9]{64}$/.test(signature) ||
    !timingSafeEqual(
      Buffer.from(signature, 'hex'),
      Buffer.from(signDiagnosticBytes(bytes, key), 'hex'),
    )
  )
    throw new InvalidDiagnosticEvent('DIAGNOSTIC_EVENT_SIGNATURE_INVALID');
  let raw: unknown;
  try {
    raw = JSON.parse(bytes.toString('utf8'));
  } catch {
    return fail();
  }
  const e = parseDiagnosticEvent(raw);
  if (!diagnosticEventBytes(e).equals(bytes))
    throw new InvalidDiagnosticEvent('DIAGNOSTIC_EVENT_ENCODING_INVALID');
  return e;
}
