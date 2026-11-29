/**
 * D3.3 – PURE, fail-closed compiler for a future operational Journey preview.
 * No IO, MongoDB, S1/S3 calls, Express, Python invocation or SHMS mutations.
 * Call ONLY with evidence assembled by trusted backend adapters, never raw HTTP bodies.
 * Output matches journey.py D3.2 resourceBundles schema but remains PREVIEW_ONLY.
 */
import { createHash } from 'node:crypto';

export interface MinuteWindow { startMinute: number; endMinute: number }
export interface CandidateResource {
  scheduleId: string; scheduleVersion: number; doctorId: string;
  roomId: string; roomVersion: number; specialtyId: string;
  windows: MinuteWindow[]; strictSlotWindows?: true;
}
export interface S2JourneySnapshot {
  schemaVersion: string; generatedAt: string; facilityId: string;
  serviceDate: string; timeZone: string; sourceHash: string;
  request: { visitId: string; status: string; primarySpecialtyId: string };
  primaryVisit: { status: string; checkedInAt: string | null };
  steps: { specialtyId: string; kind: 'PRIMARY' | 'ADDITIONAL' }[];
  resources: CandidateResource[];
}
export interface ClinicalStepEvidence {
  stepId: string; specialtyId: string; serviceCode: string;
  serviceType: 'EXAM'; durationMinutes: number;
  dependsOn: string[]; resultLagMinutes: number;
}
export interface ClinicalPlanEvidence {
  visitId: string; facilityId: string; clinicalVersion: number;
  status: 'APPROVED'; source: 'S3';
  confirmedAt: string; observedAt: string; steps: ClinicalStepEvidence[];
}
export interface PractitionerEvidence {
  practitionerId: string; facilityId: string; specialtyIds: string[];
  staffVersion: number; source: 'S1'; verifiedAt: string; eligibilityConfirmed: true;
}
export interface ResourceOccupancyEvidence {
  resourceId: string; kind: 'DOCTOR' | 'ROOM'; facilityId: string;
  source: 'S2'; capturedAt: string;
  /** True only when S2 has checked all active queues and fixed commitments for this day. */
  complete: true;
  busyIntervals: MinuteWindow[];
}
export interface JourneyPlanningEvidenceBatch {
  /** ISO timestamp at +07:00, supplied by trusted backend clock. */
  nowLocal: string;
  /** Must be proved by trusted S2 enumeration; per-Visit snapshots are NOT a complete batch. */
  facilityDayEnumerationComplete: boolean;
  snapshots: S2JourneySnapshot[];
  clinicalPlans: ClinicalPlanEvidence[];
  practitioners: PractitionerEvidence[];
  occupancy: ResourceOccupancyEvidence[];
}
export interface ResearchScenario {
  scenarioId: string; anchorLocal: string; horizonMinutes: number;
  resources: {
    id: string; kind: 'DOCTOR' | 'ROOM' | 'SCHEDULE';
    windows: { start: number; end: number }[]; busyIntervals: { start: number; end: number }[]
  }[];
  patients: {
    id: string; arriveAtMinute: number; steps: {
      id: string; serviceCode: string; durationMinutes: number;
      resultLagMinutes: number; dependsOn: string[];
      resourceBundles: { id: string; resourceIds: string[] }[];
    }[]
  }[];
}
export type PreviewBuildResult =
  | { status: 'BLOCKED'; blockers: string[]; previewOnly: true; readyForApply: false }
  | {
    status: 'PREVIEW_INPUT_READY'; scenario: ResearchScenario;
    provenance: {
      facilityId: string; serviceDate: string; s2SourceHashes: string[];
      clinicalVersions: number[]; practitionerVersions: number[]
    };
    previewOnly: true; readyForApply: false
  };

const ID = /^[a-f0-9]{24}$/;
const TOKEN = /^[A-Za-z0-9_.:-]{1,64}$/;
const HASH = /^[a-f0-9]{64}$/;
const MAX_AGE_MS = 120_000;
function validId(v: unknown): v is string { return typeof v === 'string' && ID.test(v); }
function validInt(v: unknown, lo = 0, hi = 1440): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= lo && v <= hi;
}
function validWindow(w: MinuteWindow): boolean {
  return validInt(w?.startMinute) && validInt(w?.endMinute) && w.startMinute < w.endMinute;
}
function compactWindows(rows: MinuteWindow[]): MinuteWindow[] {
  const sorted = [...rows].sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute);
  const out: MinuteWindow[] = [];
  for (const row of sorted) {
    const previous = out[out.length - 1];
    if (previous && row.startMinute <= previous.endMinute)
      previous.endMinute = Math.max(previous.endMinute, row.endMinute);
    else out.push({ ...row });
  }
  return out;
}
function boundedWindows(windows: MinuteWindow[], from: number): MinuteWindow[] {
  return compactWindows(windows.filter(validWindow).map(w => ({
    startMinute: Math.max(w.startMinute, from), endMinute: w.endMinute,
  })).filter(validWindow));
}
function validStrictSlotWindows(
  windows: MinuteWindow[]
): boolean {
  if (!windows.every(
    w =>
      validWindow(w) &&
      w.endMinute - w.startMinute === 30
  )) {
    return false;
  }

  const sorted = [...windows].sort(
    (a, b) => a.startMinute - b.startMinute
  );

  return sorted.every(
    (w, i) =>
      i === 0 ||
      sorted[i - 1]!.endMinute <= w.startMinute
  );
}

function scheduleWindows(
  resource: CandidateResource,
  from: number
): MinuteWindow[] {
  // Operational pilot: preserve exact appointment slots.
  if (resource.strictSlotWindows === true) {
    return resource.windows
      .filter(w =>
        validWindow(w) &&
        w.startMinute > from &&
        w.endMinute - w.startMinute === 30
      )
      .map(w => ({ ...w }))
      .sort((a, b) => a.startMinute - b.startMinute);
  }

  // Research scenarios retain continuous availability.
  return boundedWindows(resource.windows, from);
}
function ageValid(ts: string, now: number): boolean {
  const t = Date.parse(ts);
  return Number.isFinite(t) && t <= now && now - t <= MAX_AGE_MS;
}
function unique<T>(rows: T[], key: (row: T) => string): boolean {
  return new Set(rows.map(key)).size === rows.length;
}
function windowsToSolver(rows: MinuteWindow[]) { return rows.map(w => ({ start: w.startMinute, end: w.endMinute })); }

/** No exceptions for source quality issues: returns precise blocker codes instead. */
export function buildJourneyPreviewScenario(batch: JourneyPlanningEvidenceBatch): PreviewBuildResult {
  const errors = new Set<string>();
  const fail = (code: string) => { errors.add(code); };
  const snapshots = batch.snapshots;
  if (!batch.facilityDayEnumerationComplete) fail('S2_FACILITY_DAY_BATCH_NOT_VERIFIED');
  if (snapshots.length === 0 || snapshots.length > 12) fail('INVALID_VISIT_BATCH_SIZE');
  if (!unique(snapshots, s => s.request.visitId)) fail('DUPLICATE_VISIT');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?\+07:00$/.test(batch.nowLocal)) fail('INVALID_VIETNAM_CLOCK');
  const nowMs = Date.parse(batch.nowLocal);
  if (!Number.isFinite(nowMs)) fail('INVALID_VIETNAM_CLOCK');
  const day = batch.nowLocal.slice(0, 10);
  const nowMinute = Number(batch.nowLocal.slice(11, 13)) * 60 + Number(batch.nowLocal.slice(14, 16));
  if (nowMinute >= 1440 || !validInt(nowMinute)) fail('INVALID_PLANNING_MINUTE');
  const facility = snapshots[0]?.facilityId ?? '';
  const scopes = snapshots.every(s => s.facilityId === facility && s.serviceDate === day &&
    s.timeZone === 'Asia/Ho_Chi_Minh' && s.schemaVersion === 'shms.ai.journey-operational-snapshot.v2-s2-only' &&
    HASH.test(s.sourceHash) && ageValid(s.generatedAt, nowMs));
  if (!validId(facility) || !scopes) fail('STALE_OR_MISMATCHED_S2_SNAPSHOT');

  const plans = new Map(batch.clinicalPlans.map(p => [p.visitId, p]));
  if (!unique(batch.clinicalPlans, p => p.visitId) || batch.clinicalPlans.length !== snapshots.length)
    fail('INCOMPLETE_OR_DUPLICATE_S3_CLINICAL_PLANS');
  const practitioners = new Map(batch.practitioners.map(p => [p.practitionerId, p] as const));
  if (!unique(batch.practitioners, p => p.practitionerId)) fail('DUPLICATE_S1_PRACTITIONER_PROOF');
  const occupancy = new Map(batch.occupancy.map(o => [`${o.kind}:${o.resourceId}`, o] as const));
  if (!unique(batch.occupancy, o => `${o.kind}:${o.resourceId}`)) fail('DUPLICATE_S2_OCCUPANCY');

  // Candidate schedule tuples are from S2 only; no cartesian doctor × room combinations.
  const schedules = new Map<string, CandidateResource>();
  for (const snapshot of snapshots) for (const r of snapshot.resources) {
    if (![r.scheduleId, r.doctorId, r.roomId, r.specialtyId].every(validId) ||
      !validInt(r.scheduleVersion, 0, 2147483646) || !validInt(r.roomVersion, 0, 2147483646) ||
      !Array.isArray(r.windows) || r.windows.length === 0 || !r.windows.every(validWindow) ||
      (r.strictSlotWindows === true && !validStrictSlotWindows(r.windows))) {
      fail('INVALID_S2_SCHEDULE_CANDIDATE'); continue;
    }
    const old = schedules.get(r.scheduleId);
    if (old && JSON.stringify(old) !== JSON.stringify(r)) fail('CONFLICTING_S2_SCHEDULE_VERSION');
    else schedules.set(r.scheduleId, r);
  }

  const doctorWindows = new Map<string, MinuteWindow[]>(), roomWindows = new Map<string, MinuteWindow[]>();
  const used = new Map<string, CandidateResource>();
  const patients: ResearchScenario['patients'] = [];
  for (const snapshot of snapshots) {
    const visitId = snapshot.request.visitId;
    if (!validId(visitId) || snapshot.request.status !== 'REQUESTED') {
      fail('INVALID_JOURNEY_REQUEST'); continue;
    }
    // v1 pilot schedules only outstanding ADDITIONAL steps AFTER the primary Visit ends.
    // Never re-queue or move the first Visit's committed queue position.
    if (!['CLINICALLY_COMPLETED', 'CLOSED'].includes(snapshot.primaryVisit.status)) {
      fail(`PRIMARY_VISIT_NOT_COMPLETED:${visitId}`); continue;
    }
    const plan = plans.get(visitId);
    if (!plan || plan.facilityId !== facility || plan.source !== 'S3' || plan.status !== 'APPROVED' ||
      !validInt(plan.clinicalVersion, 0, 2147483646) || !ageValid(plan.observedAt, nowMs) ||
      !Number.isFinite(Date.parse(plan.confirmedAt)) || Date.parse(plan.confirmedAt) > nowMs ||
      plan.steps.length === 0 || plan.steps.length > 15 || !unique(plan.steps, s => s.stepId)) {
      fail(`S3_PLAN_NOT_VERIFIED:${visitId}`); continue;
    }
    const requested = new Set(snapshot.steps.map(s => s.specialtyId));
    if (!requested.has(snapshot.request.primarySpecialtyId)) fail(`PRIMARY_SPECIALTY_MISMATCH:${visitId}`);
    const steps: ResearchScenario['patients'][number]['steps'] = [];
    for (const s of plan.steps) {
      if (!TOKEN.test(s.stepId) || !TOKEN.test(s.serviceCode) || !validId(s.specialtyId) ||
        s.serviceType !== 'EXAM' || !requested.has(s.specialtyId) ||
        s.specialtyId === snapshot.request.primarySpecialtyId ||
        !validInt(s.durationMinutes, 1, 240) || !validInt(s.resultLagMinutes, 0, 1440) ||
        !Array.isArray(s.dependsOn) || !s.dependsOn.every(d => TOKEN.test(d))) {
        fail(`INVALID_CLINICAL_STEP:${visitId}`); continue;
      }
      const candidates = [...schedules.values()].filter(r => r.specialtyId === s.specialtyId);
      const bundles: ResearchScenario['patients'][number]['steps'][number]['resourceBundles'] = [];
      for (const r of candidates) {
        const doctor = practitioners.get(r.doctorId);
        if (!doctor || doctor.source !== 'S1' || doctor.eligibilityConfirmed !== true || doctor.facilityId !== facility ||
          !doctor.specialtyIds.includes(s.specialtyId) ||
          !validInt(doctor.staffVersion, 0, 2147483646) || !ageValid(doctor.verifiedAt, nowMs)) {
          fail(`S1_DOCTOR_NOT_VERIFIED:${r.doctorId}`); continue;
        }
        const dw = occupancy.get(`DOCTOR:${r.doctorId}`), rw = occupancy.get(`ROOM:${r.roomId}`);
        if (!dw || !rw || [dw, rw].some(o => o.source !== 'S2' || o.facilityId !== facility ||
          o.complete !== true || !ageValid(o.capturedAt, nowMs) ||
          !Array.isArray(o.busyIntervals) || !o.busyIntervals.every(validWindow))) {
          fail(`S2_FIXED_OCCUPANCY_NOT_VERIFIED:${r.scheduleId}`); continue;
        }
        // The operational pilot books exactly one 30-minute slot.
        if (
          r.strictSlotWindows === true &&
          s.durationMinutes !== 30
        ) {
          continue;
        }

        const rwindows = scheduleWindows(r, nowMinute);

        if (!rwindows.some(
          w => w.endMinute - w.startMinute >= s.durationMinutes
        )) {
          continue;
        }
        used.set(r.scheduleId, r);
        doctorWindows.set(r.doctorId, [...(doctorWindows.get(r.doctorId) ?? []), ...rwindows]);
        roomWindows.set(r.roomId, [...(roomWindows.get(r.roomId) ?? []), ...rwindows]);
        bundles.push({ id: `B:${r.scheduleId}`, resourceIds: [`D:${r.doctorId}`, `R:${r.roomId}`, `W:${r.scheduleId}`] });
      }
      if (bundles.length > 30) fail(`TOO_MANY_RESOURCE_BUNDLES:${visitId}:${s.stepId}`);
      if (!bundles.length) fail(`NO_VERIFIED_RESOURCE_BUNDLE:${visitId}:${s.stepId}`);
      steps.push({
        id: s.stepId, serviceCode: s.serviceCode, durationMinutes: s.durationMinutes,
        resultLagMinutes: s.resultLagMinutes, dependsOn: [...s.dependsOn], resourceBundles: bundles
      });
    }
    // Clinical plans must declare dependency only on still-pending steps. Dependencies on
    // already-completed primary work are already fulfilled and MUST be omitted by S3 adapter.
    const keys = new Set(steps.map(s => s.id));
    if (steps.some(s => s.dependsOn.some(d => !keys.has(d) || d === s.id)))
      fail(`UNRESOLVED_STEP_DEPENDENCY:${visitId}`);
    patients.push({ id: `V:${visitId}`, arriveAtMinute: nowMinute, steps });
  }

  const resources: ResearchScenario['resources'] = [];
  function appendPhysical(kind: 'DOCTOR' | 'ROOM', windowsById: Map<string, MinuteWindow[]>) {
    for (const [id, win] of windowsById) {
      const o = occupancy.get(`${kind}:${id}`);
      if (!o) { fail(`OCCUPANCY_MISSING:${kind}:${id}`); continue; }
      const fixed = [...o.busyIntervals].sort((a, b) => a.startMinute - b.startMinute);
      if (fixed.some((b, i) => i > 0 && b.startMinute < fixed[i - 1]!.endMinute))
        fail(`OVERLAPPING_FIXED_BUSY:${kind}:${id}`);
      resources.push({
        id: `${kind === 'DOCTOR' ? 'D' : 'R'}:${id}`, kind,
        windows: windowsToSolver(boundedWindows(win, nowMinute)),
        busyIntervals: windowsToSolver(fixed)
      });
    }
  }
  appendPhysical('DOCTOR', doctorWindows);
  appendPhysical('ROOM', roomWindows);
  for (const r of used.values()) {
    resources.push({
      id: `W:${r.scheduleId}`,
      kind: 'SCHEDULE',
      windows: windowsToSolver(
        scheduleWindows(r, nowMinute)
      ),
      busyIntervals: [],
    });
  }
  if (!patients.length || patients.some(p => !p.steps.length) || resources.length === 0) fail('EMPTY_PLAN');
  if (patients.reduce((sum, p) => sum + p.steps.length, 0) > 100) fail('TOO_MANY_STEPS');
  if (resources.some(r => !r.windows.length || r.busyIntervals.some(b => b.start >= b.end))) fail('INVALID_RESOURCE_WINDOWS');
  if (errors.size) return { status: 'BLOCKED', blockers: [...errors].sort(), previewOnly: true, readyForApply: false };
  const digest = createHash('sha256').update(JSON.stringify({
    day, nowMinute, patients, resources,
    hashes: snapshots.map(s => s.sourceHash), clinical: batch.clinicalPlans.map(p => p.clinicalVersion)
  })).digest('hex').slice(0, 16);
  const scenarioId = 'LIVE_PREVIEW_' + digest.toUpperCase();
  return {
    status: 'PREVIEW_INPUT_READY', scenario: {
      scenarioId, anchorLocal: `${day}T00:00:00+07:00`,
      horizonMinutes: 1440, resources: resources.sort((a, b) => a.id.localeCompare(b.id)),
      patients: patients.sort((a, b) => a.id.localeCompare(b.id))
    },
    provenance: {
      facilityId: facility, serviceDate: day, s2SourceHashes: snapshots.map(s => s.sourceHash).sort(),
      clinicalVersions: batch.clinicalPlans.map(p => p.clinicalVersion),
      practitionerVersions: batch.practitioners.map(p => p.staffVersion)
    },
    previewOnly: true, readyForApply: false
  };
}
