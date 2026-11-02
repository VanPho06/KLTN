import type { SignClinicalRecordCommand } from '../ports/clinical-signing.repository.js';
import { ClinicalError } from '../errors/clinical.error.js';
import { object } from './clinical-input.js';

export function parseSignClinicalRecord(input: unknown, key: unknown): SignClinicalRecordCommand {
  const body = object(input, [
    'expectedVersion',
    'expectedVisitVersion',
    'confirmed',
    'expectedAlertRevision',
  ]);
  if (body.confirmed !== true) {
    throw new ClinicalError('INVALID_INPUT', 'Cần confirmed=true để xác nhận ký và khóa phiếu');
  }
  function version(value: unknown, name: string): number {
    if (
      typeof value !== 'number' ||
      !Number.isSafeInteger(value) ||
      value < 0 ||
      value > 2147483647
    ) {
      throw new ClinicalError('INVALID_INPUT', `${name} phải là số nguyên không âm trong Int32`);
    }
    return value;
  }
  if (
    typeof key !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key)
  ) {
    throw new ClinicalError(
      'INVALID_INPUT',
      'Cần Idempotency-Key UUIDv4; giữ key và body khi gửi lại',
    );
  }
  return {
    expectedVersion: version(body.expectedVersion, 'expectedVersion'),
    expectedVisitVersion: version(body.expectedVisitVersion, 'expectedVisitVersion'),
    confirmed: true,
    ...(body.expectedAlertRevision === undefined
      ? {}
      : { expectedAlertRevision: version(body.expectedAlertRevision, 'expectedAlertRevision') }),
    idempotencyKey: key.toLowerCase(),
  };
}
