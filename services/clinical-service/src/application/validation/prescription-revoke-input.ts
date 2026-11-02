import { ClinicalError } from '../errors/clinical.error.js';
import { object } from './clinical-input.js';
import { prescriptionText, PrescriptionInputError } from '../../domain/prescription-draft.js';
import type { PrescriptionRevokeCommand } from '../ports/prescription-revocation.repository.js';
export function parsePrescriptionRevoke(input: unknown, key: unknown): PrescriptionRevokeCommand {
  const b = object(input, [
    'expectedRecordVersion',
    'expectedVisitVersion',
    'expectedPrescriptionVersion',
    'reason',
    'confirmed',
  ]);
  const version = (v: unknown, min: number, max: number): number => {
    if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max)
      throw new ClinicalError('INVALID_INPUT', 'Version không hợp lệ');
    return v;
  };
  if (b.confirmed !== true) throw new ClinicalError('INVALID_INPUT', 'Cần xác nhận hủy toa');
  if (
    typeof key !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key)
  )
    throw new ClinicalError('INVALID_INPUT', 'Cần Idempotency-Key UUIDv4');
  try {
    return {
      expectedRecordVersion: version(b.expectedRecordVersion, 0, 2147483646),
      expectedVisitVersion: version(b.expectedVisitVersion, 0, 2147483647),
      expectedPrescriptionVersion: version(b.expectedPrescriptionVersion, 1, 2147483646),
      reason: prescriptionText(b.reason, 1000),
      confirmed: true,
      idempotencyKey: key.toLowerCase(),
    };
  } catch (e) {
    if (e instanceof PrescriptionInputError) throw new ClinicalError('INVALID_INPUT', e.message);
    throw e;
  }
}
