import { ClinicalError } from '../errors/clinical.error.js';
import { object } from './clinical-input.js';
import {
  normalizePrescriptionItems,
  PrescriptionInputError,
  prescriptionText,
} from '../../domain/prescription-draft.js';
import type {
  SavePrescriptionDraftCommand,
  PrescriptionDraftHistoryQuery,
} from '../ports/prescription-draft.repository.js';
function bad(s: string): never {
  throw new ClinicalError('INVALID_INPUT', s);
}
function version(v: unknown, max: number): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > max)
    bad('Version phải là số nguyên trong giới hạn Int32');
  return v;
}
export function parsePrescriptionDraft(input: unknown, key: unknown): SavePrescriptionDraftCommand {
  const b = object(input, [
    'expectedRecordVersion',
    'expectedVisitVersion',
    'expectedPrescriptionVersion',
    'items',
    'reason',
  ]);
  if (
    typeof key !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key)
  )
    bad('Cần Idempotency-Key UUIDv4');
  try {
    const items = normalizePrescriptionItems(b.items),
      rxVersion =
        b.expectedPrescriptionVersion === null
          ? null
          : version(b.expectedPrescriptionVersion, 2147483646);
    if (rxVersion === null && items.length === 0) bad('Toa tạo mới phải có ít nhất một dòng');
    return {
      expectedRecordVersion: version(b.expectedRecordVersion, 2147483646),
      expectedVisitVersion: version(b.expectedVisitVersion, 2147483647),
      expectedPrescriptionVersion: rxVersion,
      items,
      reason: prescriptionText(b.reason, 1000),
      idempotencyKey: key.toLowerCase(),
    };
  } catch (e: unknown) {
    if (e instanceof PrescriptionInputError) bad(e.message);
    throw e;
  }
}
function positive(v: unknown, fallback: number, max: number) {
  if (v === undefined) return fallback;
  if (
    typeof v !== 'string' ||
    !/^([1-9]\d*)$/.test(v) ||
    !Number.isSafeInteger(Number(v)) ||
    Number(v) > max
  )
    bad('Phân trang không hợp lệ');
  return Number(v);
}
export function parsePrescriptionHistory(input: unknown): PrescriptionDraftHistoryQuery {
  const q = object(input, ['page', 'limit']);
  return { page: positive(q.page, 1, 1000), limit: positive(q.limit, 10, 20) };
}
export function parseDrugSearch(input: unknown) {
  const q = object(input, ['q', 'limit']);
  if (
    q.q !== undefined &&
    (typeof q.q !== 'string' || q.q.trim().length > 100 || /[\u0000-\u001f\u007f]/.test(q.q))
  )
    bad('q phải là chuỗi tối đa 100 ký tự');
  return { q: typeof q.q === 'string' ? q.q.trim() : '', limit: positive(q.limit, 20, 50) };
}
