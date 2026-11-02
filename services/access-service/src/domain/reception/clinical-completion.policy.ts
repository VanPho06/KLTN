export interface CompletionState {
  mode: string; status: string; version: number; expectedVersion: number;
  patientMatches: boolean; doctorMatches: boolean; hasEndMarkers: boolean;
  checkedInAt: number; updatedAt: number; signedAt: number; receivedAt: number;
  queueStatus: string; queueVersion: number; queueStartedAt: number; queueCompletedAt: number | null;
}
// Policy for the current S3 single-doctor, first-sign workflow. No payment/dispensing closure.
export function clinicalCompletionBlocker(s: CompletionState): string | null {
  if (!s.patientMatches) return 'PATIENT_MISMATCH';
  if (!s.doctorMatches) return 'DOCTOR_ASSIGNMENT_CHANGED';
  if (s.mode !== 'IN_PERSON' || s.status !== 'IN_EXAMINATION' || s.hasEndMarkers) return 'VISIT_STATE_CHANGED';
  if (s.version !== s.expectedVersion) return 'VISIT_VERSION_CHANGED';
  if (!Number.isSafeInteger(s.version) || s.version < 0 || s.version >= 2147483647 ||
      !Number.isSafeInteger(s.queueVersion) || s.queueVersion < 0 || s.queueVersion >= 2147483647) return 'VERSION_LIMIT_REACHED';
  if (![s.checkedInAt,s.updatedAt,s.signedAt,s.receivedAt,s.queueStartedAt].every(Number.isFinite) ||
      s.signedAt < s.checkedInAt || s.signedAt < s.updatedAt || s.signedAt < s.queueStartedAt ||
      s.signedAt > s.receivedAt + 60000) return 'EVENT_TIME_INCONSISTENT';
  if (s.queueStatus === 'IN_SERVICE' && s.queueCompletedAt === null) return null;
  if (s.queueStatus === 'DONE' && s.queueCompletedAt !== null && Number.isFinite(s.queueCompletedAt) &&
      s.queueCompletedAt >= s.queueStartedAt && s.queueCompletedAt <= s.signedAt) return null;
  return 'QUEUE_STATE_CHANGED';
}
