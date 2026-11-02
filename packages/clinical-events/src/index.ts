import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const EVENT_TYPE = 'ClinicalRecordSigned.v1' as const;
export const CONSUMER_NAME = 'access.clinical-completion.v1' as const;
export const MAX_EVENT_BYTES = 8192;
export interface ClinicalRecordSigned {
  eventId: string; eventType: typeof EVENT_TYPE; schemaVersion: 'v1';
  producerService: 'clinical-service'; aggregateType: 'CLINICAL_RECORD';
  aggregateId: string; correlationId: string; occurredAt: string;
  payload: {
    facilityId: string; visitId: string; patientId: string;
    clinicalRecordId: string; signedVersionId: string;
    signedVersionNumber: 1; recordVersion: number;
    doctorId: string; actorAccountId: string; signedAt: string; visitVersionAtSign: number;
  };
}
export class InvalidClinicalEvent extends Error {
  constructor(readonly code: string) { super(code); this.name = 'InvalidClinicalEvent'; }
}
function fail(): never { throw new InvalidClinicalEvent('INVALID_EVENT_CONTRACT'); }
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  const v = value as Record<string, unknown>;
  if (Object.keys(v).length !== keys.length || keys.some(k => !Object.hasOwn(v, k))) return fail();
  return v;
}
function text(v: unknown, re: RegExp): string { if (typeof v !== 'string' || !re.test(v)) return fail(); return v; }
function id(v: unknown) { return text(v, /^[a-f0-9]{24}$/); }
export function isEventId(v: unknown): v is string { return typeof v === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v); }
function timestamp(v: unknown): string {
  if (typeof v !== 'string' || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString() !== v) return fail();
  return v;
}
function integer(v: unknown, min: number): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > 2147483647) return fail();
  return v;
}
// Strict allowlist + stable key order. No patient name, phone, notes or token on the bus.
export function parseClinicalEvent(input: unknown): ClinicalRecordSigned {
  const v = object(input, ['eventId','eventType','schemaVersion','producerService','aggregateType','aggregateId','correlationId','occurredAt','payload']);
  const p = object(v.payload, ['facilityId','visitId','patientId','clinicalRecordId','signedVersionId','signedVersionNumber','recordVersion','doctorId','actorAccountId','signedAt','visitVersionAtSign']);
  if (!isEventId(v.eventId) || v.eventType !== EVENT_TYPE || v.schemaVersion !== 'v1' ||
      v.producerService !== 'clinical-service' || v.aggregateType !== 'CLINICAL_RECORD' || p.signedVersionNumber !== 1) return fail();
  const result: ClinicalRecordSigned = {
    eventId: v.eventId, eventType: EVENT_TYPE, schemaVersion: 'v1', producerService: 'clinical-service',
    aggregateType: 'CLINICAL_RECORD', aggregateId: id(v.aggregateId),
    correlationId: text(v.correlationId, /^[A-Za-z0-9._:-]{1,100}$/), occurredAt: timestamp(v.occurredAt),
    payload: { facilityId:id(p.facilityId),visitId:id(p.visitId),patientId:id(p.patientId),
      clinicalRecordId:id(p.clinicalRecordId),signedVersionId:id(p.signedVersionId),signedVersionNumber:1,
      recordVersion:integer(p.recordVersion,1),doctorId:id(p.doctorId),actorAccountId:id(p.actorAccountId),
      signedAt:timestamp(p.signedAt),visitVersionAtSign:integer(p.visitVersionAtSign,0) },
  };
  if (result.aggregateId !== result.payload.clinicalRecordId || result.occurredAt !== result.payload.signedAt) return fail();
  return result;
}
export function eventBytes(event: ClinicalRecordSigned): Buffer { return Buffer.from(JSON.stringify(parseClinicalEvent(event)), 'utf8'); }
export function eventHash(event: ClinicalRecordSigned): string { return createHash('sha256').update(eventBytes(event)).digest('hex'); }
export function readSigningKey(value: string | undefined): Buffer {
  if (!value || !/^[a-f0-9]{64}$/i.test(value)) throw new Error('CLINICAL_EVENT_HMAC_KEY cần 64 ký tự hex');
  return Buffer.from(value, 'hex');
}
export function signEventBytes(bytes: Buffer, key: Buffer): string {
  return createHmac('sha256', key).update('shms:clinical-event:v1\0').update(bytes).digest('hex');
}
export function decodeSignedEvent(bytes: Buffer, signature: unknown, key: Buffer): ClinicalRecordSigned {
  if (bytes.length === 0 || bytes.length > MAX_EVENT_BYTES) throw new InvalidClinicalEvent('EVENT_SIZE_INVALID');
  if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature) ||
      !timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(signEventBytes(bytes, key), 'hex'))) {
    throw new InvalidClinicalEvent('EVENT_SIGNATURE_INVALID');
  }
  let raw: unknown;
  try { raw = JSON.parse(bytes.toString('utf8')); } catch { return fail(); }
  const event = parseClinicalEvent(raw);
  // Reject extra fields, duplicate JSON keys and noncanonical encodings.
  if (!eventBytes(event).equals(bytes)) throw new InvalidClinicalEvent('EVENT_ENCODING_INVALID');
  return event;
}
