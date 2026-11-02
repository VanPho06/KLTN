import { ClinicalError } from '../errors/clinical.error.js';
import { object } from './clinical-input.js';
import { diagnosticText, DiagnosticInputError } from '../../domain/diagnostic-order-draft.js';
import type { IssueDiagnosticCommand } from '../ports/diagnostic-issue.repository.js';
function v(x: unknown, max: number) {
  if (typeof x !== 'number' || !Number.isSafeInteger(x) || x < 0 || x > max)
    throw new ClinicalError('INVALID_INPUT', 'Version không hợp lệ');
  return x;
}
export function parseDiagnosticIssue(body: unknown, key: unknown): IssueDiagnosticCommand {
  const b = object(body, [
    'expectedRecordVersion',
    'expectedVisitVersion',
    'expectedDraftVersion',
    'reason',
    'confirmed',
  ]);
  if (b.confirmed !== true)
    throw new ClinicalError('INVALID_INPUT', 'Cần xác nhận gửi chỉ định');
  if (
    typeof key !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key)
  )
    throw new ClinicalError('INVALID_INPUT', 'Cần Idempotency-Key UUIDv4');
  try {
    return {
      expectedRecordVersion: v(b.expectedRecordVersion, 2147483646),
      expectedVisitVersion: v(b.expectedVisitVersion, 2147483647),
      expectedDraftVersion: v(b.expectedDraftVersion, 2147483646),
      reason: diagnosticText(b.reason, 1000),
      confirmed: true,
      idempotencyKey: key.toLowerCase(),
    };
  } catch (e) {
    if (e instanceof DiagnosticInputError) throw new ClinicalError('INVALID_INPUT', e.message);
    throw e;
  }
}
