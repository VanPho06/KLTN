import { ClinicalError } from '../errors/clinical.error.js';
import { object } from './clinical-input.js';
import { parsePrescriptionDraft } from './prescription-draft-input.js';
import type { PrescriptionReplaceCommand } from '../ports/prescription-replacement.repository.js';
export function parsePrescriptionReplace(input: unknown, key: unknown): PrescriptionReplaceCommand {
  const b = object(input, [
    'expectedRecordVersion',
    'expectedVisitVersion',
    'expectedPrescriptionVersion',
    'items',
    'reason',
    'confirmed',
  ]);
  if (b.confirmed !== true)
    throw new ClinicalError('INVALID_INPUT', 'Cần xác nhận lập toa thay thế');
  const version = b.expectedPrescriptionVersion;
  if (
    typeof version !== 'number' ||
    !Number.isSafeInteger(version) ||
    version < 2 ||
    version > 2147483647
  )
    throw new ClinicalError('INVALID_INPUT', 'Version toa nguồn đã hủy phải từ 2 đến 2147483647');
  const draft = parsePrescriptionDraft(
    {
      expectedRecordVersion: b.expectedRecordVersion,
      expectedVisitVersion: b.expectedVisitVersion,
      expectedPrescriptionVersion: null,
      items: b.items,
      reason: b.reason,
    },
    key,
  );
  return { ...draft, expectedPrescriptionVersion: version, confirmed: true };
}
