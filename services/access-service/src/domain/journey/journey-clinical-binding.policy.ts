
export interface JourneyBindingInput {
  facilityId: string;
  visitId: string;
  patientId: string;
  requestedSpecialtyIds: string[];
  primarySpecialtyId: string;
  requestStatus: string;
  visitStatus: string;
  visitMode: string;
  visitSpecialtyId: string;
  steps: readonly { specialtyId: string }[];
}

/**
 * Pure domain policy.
 * A reception request is never treated as clinical approval.
 */
export function journeyBindingBlocker(
  value: JourneyBindingInput | null,
): string | null {
  if (!value) return 'JOURNEY_BINDING_NOT_FOUND';

  if (
    value.requestStatus !== 'REQUESTED' ||
    value.visitMode !== 'IN_PERSON' ||
    value.visitSpecialtyId !== value.primarySpecialtyId
  ) {
    return 'JOURNEY_SCOPE_MISMATCH';
  }

  if (
    ![
      'IN_EXAMINATION',
      'WAITING_RESULTS',
      'CLINICALLY_COMPLETED',
      'CLOSED',
    ].includes(value.visitStatus)
  ) {
    return 'PRIMARY_VISIT_STATE_NOT_ELIGIBLE';
  }

  const requested = new Set(value.requestedSpecialtyIds);

  if (
    requested.size !== value.requestedSpecialtyIds.length ||
    !requested.has(value.primarySpecialtyId)
  ) {
    return 'JOURNEY_REQUEST_INCONSISTENT';
  }

  if (
    value.steps.length < 1 ||
    value.steps.length > 8 ||
    value.steps.some(
      step =>
        step.specialtyId === value.primarySpecialtyId ||
        !requested.has(step.specialtyId),
    )
  ) {
    return 'CLINICAL_STEP_OUTSIDE_REQUEST';
  }

  return null;
}
