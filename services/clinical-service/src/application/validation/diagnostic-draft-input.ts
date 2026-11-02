import { ClinicalError } from '../errors/clinical.error.js';
import { object } from './clinical-input.js';
import {
  normalizeDiagnosticItems,
  diagnosticText,
  DiagnosticInputError,
} from '../../domain/diagnostic-order-draft.js';
import type { SaveDiagnosticDraftCommand } from '../ports/diagnostic-draft.repository.js';
import type { DiagnosticCatalogQuery } from '../ports/diagnostic-catalog.port.js';
function bad(s: string): never {
  throw new ClinicalError('INVALID_INPUT', s);
}
function version(v: unknown, max: number) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > max)
    bad('Version phải là số nguyên trong Int32');
  return v;
}
export function parseDiagnosticDraft(body: unknown, key: unknown): SaveDiagnosticDraftCommand {
  const b = object(body, [
    'expectedRecordVersion',
    'expectedVisitVersion',
    'expectedDraftVersion',
    'items',
    'reason',
  ]);
  if (
    typeof key !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key)
  )
    bad('Cần Idempotency-Key UUIDv4');
  try {
    const items = normalizeDiagnosticItems(b.items),
      expectedDraftVersion =
        b.expectedDraftVersion === null ? null : version(b.expectedDraftVersion, 2147483646);
    if (expectedDraftVersion === null && !items.length)
      bad('Bản nháp mới cần ít nhất một dịch vụ');
    return {
      expectedRecordVersion: version(b.expectedRecordVersion, 2147483646),
      expectedVisitVersion: version(b.expectedVisitVersion, 2147483647),
      expectedDraftVersion,
      items,
      reason: diagnosticText(b.reason, 1000),
      idempotencyKey: key.toLowerCase(),
    };
  } catch (e) {
    if (e instanceof DiagnosticInputError) bad(e.message);
    throw e;
  }
}
function positive(v: unknown, defaultValue: number, max: number) {
  if (v === undefined) return defaultValue;
  if (
    typeof v !== 'string' ||
    !/^([1-9]\d*)$/.test(v) ||
    !Number.isSafeInteger(Number(v)) ||
    Number(v) > max
  )
    bad('Phân trang không hợp lệ');
  return Number(v);
}
export function parseDiagnosticSearch(value: unknown): DiagnosticCatalogQuery {
  const q = object(value, ['q', 'limit', 'serviceType']);
  if (
    q.q !== undefined &&
    (typeof q.q !== 'string' || q.q.trim().length > 100 || /[\u0000-\u001f\u007f]/.test(q.q))
  )
    bad('q không hợp lệ');
  if (q.serviceType !== undefined && q.serviceType !== 'LAB' && q.serviceType !== 'IMAGING')
    bad('serviceType chỉ nhận LAB hoặc IMAGING');
  return {
    q: typeof q.q === 'string' ? q.q.trim() : '',
    limit: positive(q.limit, 20, 50),
    ...(q.serviceType ? { serviceType: q.serviceType } : {}),
  };
}
export function parseDiagnosticHistory(value: unknown) {
  const q = object(value, ['page', 'limit']);
  return { page: positive(q.page, 1, 1000), limit: positive(q.limit, 10, 20) };
}
