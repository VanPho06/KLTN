import { normalizeDiagnoses, InvalidDiagnosisError } from '../../domain/clinical-diagnosis.js';
import { ClinicalError } from '../errors/clinical.error.js';
import type {
  SaveDiagnosesCommand,
  DiagnosisHistoryQuery,
} from '../ports/clinical-diagnosis.repository.js';
import { object } from './clinical-input.js';
function bad(message: string): never {
  throw new ClinicalError('INVALID_INPUT', message);
}
function version(v: unknown, max: number): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > max)
    bad('expectedVersion/expectedVisitVersion phải là số nguyên trong giới hạn Int32');
  return v;
}
export function parseSaveDiagnoses(body: unknown, key: unknown): SaveDiagnosesCommand {
  const b = object(body, ['expectedVersion', 'expectedVisitVersion', 'diagnoses', 'reason']);
  if (
    typeof key !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key)
  )
    bad('Cần Idempotency-Key UUIDv4');
  if (
    typeof b.reason !== 'string' ||
    b.reason.trim().length < 3 ||
    b.reason.trim().length > 500 ||
    /[\u0000-\u001f\u007f]/.test(b.reason)
  )
    bad('reason cần 3–500 ký tự, không chứa ký tự điều khiển');
  try {
    return {
      expectedVersion: version(b.expectedVersion, 2147483646),
      expectedVisitVersion: version(b.expectedVisitVersion, 2147483647),
      diagnoses: normalizeDiagnoses(b.diagnoses),
      reason: b.reason.trim(),
      idempotencyKey: key.toLowerCase(),
    };
  } catch (e: unknown) {
    if (e instanceof InvalidDiagnosisError) bad(e.message);
    throw e;
  }
}
export function parseDiagnosisHistory(input: unknown): DiagnosisHistoryQuery {
  const b = object(input, ['page', 'limit']);
  function positive(v: unknown, fallback: number, max: number) {
    if (v === undefined) return fallback;
    if (
      typeof v !== 'string' ||
      !/^[1-9]\d*$/.test(v) ||
      !Number.isSafeInteger(Number(v)) ||
      Number(v) > max
    )
      bad('page/limit không hợp lệ');
    return Number(v);
  }
  return { page: positive(b.page, 1, 1000), limit: positive(b.limit, 5, 10) };
}
