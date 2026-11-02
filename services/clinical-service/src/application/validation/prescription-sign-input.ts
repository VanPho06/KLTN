import { ClinicalError } from '../errors/clinical.error.js';
import { object } from './clinical-input.js';
import type { PrescriptionSignCommand } from '../ports/prescription-signing.repository.js';
function version(v: unknown, max: number): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > max)
    throw new ClinicalError(
      'INVALID_INPUT',
      'Version phải là số nguyên không âm trong giới hạn Int32',
    );
  return v;
}
export function parsePrescriptionSign(body: unknown, key: unknown): PrescriptionSignCommand {
  const b = object(body, [
    'expectedRecordVersion',
    'expectedVisitVersion',
    'expectedPrescriptionVersion',
    'expectedAlertRevision',
    'confirmed',
  ]);
  if (b.confirmed !== true)
    throw new ClinicalError(
      'INVALID_INPUT',
      'Cần xác nhận nội dung toa và danh sách cảnh báo trước khi ký',
    );
  if (
    typeof key !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key)
  )
    throw new ClinicalError('INVALID_INPUT', 'Cần Idempotency-Key UUIDv4');
  return {
    expectedRecordVersion: version(b.expectedRecordVersion, 2147483646),
    expectedVisitVersion: version(b.expectedVisitVersion, 2147483647),
    expectedPrescriptionVersion: version(b.expectedPrescriptionVersion, 2147483646),
    expectedAlertRevision: version(b.expectedAlertRevision, 2147483647),
    confirmed: true,
    idempotencyKey: key.toLowerCase(),
  };
}
