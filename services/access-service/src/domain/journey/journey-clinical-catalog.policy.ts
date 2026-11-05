
import type {
  JourneyCatalogSnapshot,
} from './journey-clinical-catalog.types.js';

const ID = /^[0-9a-f]{24}$/;
const HASH = /^[0-9a-f]{64}$/;
const SERVICE = /^[A-Z0-9][A-Z0-9_-]{0,39}$/;
const STEP = /^[A-Za-z0-9_.:-]{1,64}$/;

export function auditJourneyClinicalCatalog(
  state: JourneyCatalogSnapshot,
  facilityId: string,
  visitId: string,
): string[] {
  const errors = new Set<string>();
  const fail = (code: string) => errors.add(code);

  const { facility, inbox, evidence, request, visit } = state;

  if (
    facility?.status !== 'ACTIVE' ||
    facility.timeZone !== 'Asia/Ho_Chi_Minh'
  ) {
    fail('FACILITY_NOT_ACTIVE_OR_TIMEZONE_INVALID');
  }

  if (!evidence) {
    fail('S3_APPROVED_PLAN_NOT_RECEIVED');
    return [...errors].sort();
  }

  if (
    evidence.facilityId !== facilityId ||
    evidence.visitId !== visitId ||
    !ID.test(evidence.patientId) ||
    !ID.test(evidence.planId) ||
    !ID.test(evidence.journeyRequestId) ||
    !HASH.test(evidence.payloadHash) ||
    evidence.clinicalVersion !== 1 ||
    evidence.status !==
      'RECEIVED_PENDING_CATALOG_VERIFICATION' ||
    !Number.isFinite(Date.parse(evidence.confirmedAt)) ||
    !Number.isFinite(Date.parse(evidence.receivedAt))
  ) {
    fail('INVALID_S3_EVIDENCE');
  }

  if (
    !inbox ||
    inbox.eventId !== evidence.eventId ||
    inbox.eventType !== 'JourneyClinicalPlanApproved.v1' ||
    inbox.status !== 'PROCESSED' ||
    inbox.payloadHash !== evidence.payloadHash
  ) {
    fail('S3_INBOX_PROOF_NOT_VERIFIED');
  }

  if (!request || !visit) {
    fail('S2_JOURNEY_BINDING_MISSING');
    return [...errors].sort();
  }

  if (
    request.id !== evidence.journeyRequestId ||
    request.patientId !== evidence.patientId ||
    visit.patientId !== evidence.patientId ||
    visit.id !== visitId ||
    request.serviceDate !== visit.serviceDate ||
    request.status !== 'REQUESTED' ||
    visit.mode !== 'IN_PERSON' ||
    visit.specialtyId !== request.primarySpecialtyId ||
    ![
      'IN_EXAMINATION',
      'WAITING_RESULTS',
      'CLINICALLY_COMPLETED',
      'CLOSED',
    ].includes(visit.status)
  ) {
    fail('S2_JOURNEY_BINDING_MISMATCH');
  }

  const requested = new Set(request.requestedSpecialtyIds);

  if (
    requested.size !== request.requestedSpecialtyIds.length ||
    !requested.has(request.primarySpecialtyId) ||
    request.requestedSpecialtyIds.some(id => !ID.test(id))
  ) {
    fail('JOURNEY_REQUEST_INCONSISTENT');
  }

  if (
    !Array.isArray(evidence.steps) ||
    evidence.steps.length < 1 ||
    evidence.steps.length > 8
  ) {
    fail('INVALID_CLINICAL_STEP_COUNT');
    return [...errors].sort();
  }

  const serviceMap = new Map(
    state.services.map(service => [
      service.serviceCode,
      service,
    ]),
  );

  const specialtyMap = new Map(
    state.specialties.map(specialty => [
      specialty.id,
      specialty,
    ]),
  );

  const departmentMap = new Map(
    state.departments.map(department => [
      department.id,
      department,
    ]),
  );

  if (serviceMap.size !== state.services.length) {
    fail('DUPLICATE_SERVICE_CATALOG');
  }

  const stepIds = new Set<string>();

  for (const step of evidence.steps) {
    if (
      !STEP.test(step.stepId) ||
      stepIds.has(step.stepId)
    ) {
      fail('DUPLICATE_OR_INVALID_STEP_ID');
    }

    stepIds.add(step.stepId);

    if (
      !ID.test(step.specialtyId) ||
      !SERVICE.test(step.serviceCode) ||
      step.serviceType !== 'EXAM' ||
      !Number.isSafeInteger(step.durationMinutes) ||
      step.durationMinutes < 1 ||
      step.durationMinutes > 240 ||
      step.resultLagMinutes !== 0
    ) {
      fail('INVALID_CLINICAL_STEP');
      continue;
    }

    if (
      step.specialtyId === request.primarySpecialtyId ||
      !requested.has(step.specialtyId)
    ) {
      fail('UNREQUESTED_CLINICAL_SPECIALTY');
    }

    const service = serviceMap.get(step.serviceCode);
    const specialty = specialtyMap.get(step.specialtyId);
    const department = specialty
      ? departmentMap.get(specialty.departmentId)
      : undefined;

    if (
      !service ||
      service.status !== 'ACTIVE' ||
      service.serviceType !== 'EXAM' ||
      service.specialtyId !== step.specialtyId ||
      service.durationMinutes !== step.durationMinutes ||
      service.requiresRoom !== true ||
      !Number.isSafeInteger(service.version) ||
      service.version < 0
    ) {
      fail('SERVICE_CATALOG_MISMATCH');
    }

    if (
      !specialty ||
      specialty.status !== 'ACTIVE' ||
      !department ||
      department.status !== 'ACTIVE' ||
      service?.departmentId !== specialty.departmentId ||
      !Number.isSafeInteger(specialty.version) ||
      specialty.version < 0 ||
      !Number.isSafeInteger(department.version) ||
      department.version < 0
    ) {
      fail('SPECIALTY_DEPARTMENT_MISMATCH');
    }
  }

  const graph = new Map(
    evidence.steps.map(step => [step.stepId, step]),
  );

  const colors = new Map<string, number>();

  function visitStep(id: string): boolean {
    if (colors.get(id) === 1) return false;
    if (colors.get(id) === 2) return true;

    const step = graph.get(id);
    if (!step) return false;

    colors.set(id, 1);

    if (
      !Array.isArray(step.dependsOn) ||
      step.dependsOn.length > 7 ||
      new Set(step.dependsOn).size !== step.dependsOn.length
    ) {
      return false;
    }

    for (const dependency of step.dependsOn) {
      if (!STEP.test(dependency) || !visitStep(dependency)) {
        return false;
      }
    }

    colors.set(id, 2);
    return true;
  }

  if (
    evidence.steps.some(step => !visitStep(step.stepId))
  ) {
    fail('INVALID_OR_CYCLIC_STEP_DEPENDENCY');
  }

  return [...errors].sort();
}
