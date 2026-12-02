import { parseObservationCorrections, parseHistoricalAlertCorrections } from '../../domain/clinical-amendment-corrections.js';
import { ClinicalError } from '../errors/clinical.error.js';
import { id, object } from './clinical-input.js';
import { parseSaveDraft } from './clinical-draft-input.js';
import { normalizeDiagnoses, InvalidDiagnosisError } from '../../domain/clinical-diagnosis.js';
import { REQUIRED_SIGN_FIELDS } from '../../domain/clinical-signing-policy.js';
import type {
  AmendClinicalRecordCommand,
  ClinicalVersionsQuery,
} from '../ports/clinical-amendment.repository.js';
function bad(message: string): never {
  throw new ClinicalError('INVALID_INPUT', message);
}
export function parseAmendClinicalRecord(input: unknown, key: unknown): AmendClinicalRecordCommand {
  const b = object(input, [
    'expectedVersion',
    'expectedVisitVersion',
    'expectedSignedVersionId',
    'contentSnapshot',
    'diagnoses',
    'amendmentReason',
    'observationCorrections',
    'historicalAlertCorrections',
    'confirmed',
  ]);
  if (b.confirmed !== true) bad('Cần confirmed=true để xác nhận tạo và ký bản đính chính');
  if (
    typeof b.amendmentReason !== 'string' ||
    b.amendmentReason.trim().length < 3 ||
    b.amendmentReason.trim().length > 2000 ||
    /[\u0000-\u001f\u007f]/.test(b.amendmentReason)
  )
    bad('amendmentReason cần 3–2000 ký tự, không chứa ký tự điều khiển');
  let observationCorrections: ReturnType<typeof parseObservationCorrections>;
  let historicalAlertCorrections: ReturnType<typeof parseHistoricalAlertCorrections>;
  try { observationCorrections = parseObservationCorrections(b.observationCorrections); historicalAlertCorrections = parseHistoricalAlertCorrections(b.historicalAlertCorrections); }
  catch(e) { bad(e instanceof Error ? e.message : 'Đính chính không hợp lệ'); }
  const draft = parseSaveDraft(
    {
      expectedVersion: b.expectedVersion,
      expectedVisitVersion: b.expectedVisitVersion,
      draftContent: b.contentSnapshot,
    },
    key,
  );
  if (REQUIRED_SIGN_FIELDS.some((field) => !draft.draftContent[field].trim()))
    bad('Bản đính chính cần đủ năm trường nội dung bắt buộc như bản ký');
  try {
    const diagnoses = normalizeDiagnoses(b.diagnoses);
    if (diagnoses.length === 0) bad('Bản đính chính cần chẩn đoán chính');
    return {
      expectedVersion: draft.expectedVersion,
      expectedVisitVersion: draft.expectedVisitVersion,
      expectedSignedVersionId: id(b.expectedSignedVersionId),
      contentSnapshot: draft.draftContent,
      diagnoses,
      amendmentReason: b.amendmentReason.trim(),
      ...(observationCorrections.length ? {observationCorrections} : {}),
      ...(historicalAlertCorrections.length ? {historicalAlertCorrections} : {}),
      confirmed: true,
      idempotencyKey: draft.idempotencyKey,
    };
  } catch (e: unknown) {
    if (e instanceof InvalidDiagnosisError) bad(e.message);
    throw e;
  }
}
export function parseClinicalVersions(input: unknown): ClinicalVersionsQuery {
  const q = object(input, ['page', 'limit']);
  function positive(value: unknown, fallback: number, max: number): number {
    if (value === undefined) return fallback;
    if (
      typeof value !== 'string' ||
      !/^([1-9]\d*)$/.test(value) ||
      !Number.isSafeInteger(Number(value)) ||
      Number(value) > max
    )
      bad('page/limit không hợp lệ');
    return Number(value);
  }
  return { page: positive(q.page, 1, 1000), limit: positive(q.limit, 10, 20) };
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
