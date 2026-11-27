export interface DiagnosticResultEvidence {
  status: string;
  versionNumber: number;
  criticalFlag: boolean;
  doctorAcknowledgedAt: string | null;
}

export function isDiagnosticItemResolved(
  result: DiagnosticResultEvidence | null
): boolean {
  if (!result) {
    return false;
  }

  if (result.status !== 'RELEASED') {
    return false;
  }

  if (
    !Number.isSafeInteger(result.versionNumber) ||
    result.versionNumber < 1
  ) {
    return false;
  }

  if (result.criticalFlag === true) {
    return result.doctorAcknowledgedAt !== null;
  }

  return result.criticalFlag === false;
}