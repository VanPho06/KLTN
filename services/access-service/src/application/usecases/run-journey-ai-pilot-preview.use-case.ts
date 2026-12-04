/**
 * D3.5 demo-only clinical Journey Preview, assembled entirely from authenticated,
 * already-existing SHMS reads; never trusts a user-supplied scenario or plan.
 * The pilot is single-Visit, single-day and PREVIEW ONLY. No booking writes.
 * Physician permission is enforced by S3's clinician-only plan read endpoint.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CatalogAuthorizationPort } from '../ports/catalog-authorization.port.js';
import { CatalogError } from '../errors/catalog.error.js';
import { buildJourneyPreviewScenario } from './build-journey-preview-scenario.js';
import type { JourneyPlanningEvidenceBatch, ResearchScenario } from './build-journey-preview-scenario.js';
import { parseJourneyVisitId } from './journey-request.use-cases.js';
import { mergeJourneyEvidenceV3, type CollectedJourneyEvidence } from './merge-journey-evidence-v3.js';
import { attachPatientAvailability } from './attach-patient-availability.js';

const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]']);
const IGNORE_LEGACY_BLOCKERS = new Set([
  'S1_PRACTITIONER_PROOF_NOT_INTEGRATED',
  'S2_REALTIME_OCCUPANCY_NOT_YET_PROVEN',
  'S3_APPROVED_STEPS_NOT_INTEGRATED',
]);
const MAX_BYTES = 512 * 1024;
function requireVerified(condition: unknown, code: string): asserts condition {
  if (!condition) throw new CatalogError('INVALID_INPUT', `AI_JOURNEY_BLOCKED:${code}`);
}
function record(raw: unknown): Record<string, unknown> {
  requireVerified(raw && typeof raw === 'object' && !Array.isArray(raw), 'INVALID_EVIDENCE_SHAPE');
  return raw as Record<string, unknown>;
}
function localNow(): string {
  // Vietnamese day and minute; all source evidence must be fresh (<120s).
  return new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 23) + '+07:00';
}
function gatewayOrigin(): string {
  const value = process.env.SHMS_JOURNEY_AI_GATEWAY_URL ?? 'http://127.0.0.1:3000';
  const u = new URL(value);
  if (u.protocol !== 'http:' || !LOCAL.has(u.hostname) || u.pathname !== '/' ||
    u.username || u.password || u.search || u.hash) throw new Error('Journey AI gateway must be localhost HTTP origin');
  return u.origin;
}
function solverPath(): string {
  // pnpm --filter runs from services/access-service. Explicit root overrides discovery.
  const roots = [process.env.SHMS_REPO_ROOT, resolve(process.cwd(), '../..'), process.cwd()]
    .filter((v): v is string => !!v);
  for (const root of roots) {
    const script = resolve(root, 'infrastructure/ai-scheduling-service/scripts/solve-journey-preview-stdin.py');
    if (existsSync(script)) return script;
  }
  throw new Error('Journey Python runner missing; install D3.4e and configure SHMS_REPO_ROOT');
}
function solveScenario(scenario: ResearchScenario): Promise<Record<string, unknown>> {
  const script = solverPath();
  const python = process.env.SHMS_PYTHON || 'python';
  return new Promise((fulfill, reject) => {
    const child = spawn(python, [script], { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', done = false;
    const fail = (e: Error) => { if (!done) { done = true; clearTimeout(timer); child.kill(); reject(e); } };
    const timer = setTimeout(() => fail(new Error('AI solver timeout')), 12_000);
    child.on('error', fail);
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      if (Buffer.byteLength(stdout) > MAX_BYTES) fail(new Error('AI solver output too large'));
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
      if (Buffer.byteLength(stderr) > 4096) fail(new Error('AI solver stderr too large'));
    });
    child.on('close', code => {
      if (done) return;
      clearTimeout(timer); done = true;
      if (code !== 0) { reject(new Error(`AI solver exited ${code}: ${stderr.slice(0, 200)}`)); return; }
      try { fulfill(record(JSON.parse(stdout) as unknown)); }
      catch { reject(new Error('AI solver returned invalid JSON')); }
    });
    const payload = JSON.stringify(scenario);
    if (Buffer.byteLength(payload, 'utf8') > 256 * 1024) { fail(new Error('AI scenario too large')); return; }
    child.stdin.on('error', fail);
    child.stdin.end(payload, 'utf8');
  });
}

export class RunJourneyAiPilotPreviewUseCase {
  private busy = false;
  constructor(private readonly authorization: CatalogAuthorizationPort) { }
  async execute(token: string, rawVisitId: unknown) {
    return this.run(token, rawVisitId, false);
  }
  async executeBatch(token: string, rawVisitId: unknown) {
    return this.run(token, rawVisitId, true);
  }
  private async run(token: string, rawVisitId: unknown, allPending: boolean) {
    if (process.env.SHMS_JOURNEY_AI_WEB_ENABLED !== '1' || process.env.NODE_ENV === 'production')
      throw new CatalogError('FORBIDDEN', 'Journey AI Preview chưa được bật trong môi trường demo');
    const visitId = parseJourneyVisitId(rawVisitId);
    const actor = await this.authorization.authorize(token, 'vis.visit.read');
    if (this.busy) throw new CatalogError('INVALID_INPUT', 'AI_JOURNEY_BUSY: đã có một lần tối ưu đang chạy');
    this.busy = true;
    try {
      const origin = gatewayOrigin();
      const get = async (path: string): Promise<Record<string, unknown>> => {
        const response = await fetch(origin + path, {
          headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(7000), redirect: 'error',
        });
        if (!response.ok) throw new CatalogError('INVALID_INPUT', `EVIDENCE_HTTP_${response.status}:${path}`);
        const raw = record(await response.json());
        return record(raw.data ?? raw);
      };
      const patientProofs=new Map<string,unknown>();
      const collect = async (visitId: string): Promise<CollectedJourneyEvidence & {facility: Record<string, unknown>}> => {
      const base = `/access/journeys/visits/${visitId}`;
      const snapshot = await get(`${base}/snapshot`);
      requireVerified(snapshot.facilityId === actor.facilityId, 'FACILITY_SCOPE_MISMATCH');
      const day = String(snapshot.serviceDate ?? '');
      requireVerified(day === localNow().slice(0, 10), 'VISIT_NOT_TODAY');
      const [facility, practitioner, clinicalProof, clinicalPlanRead, occupancy] = await Promise.all([
        get(`/access/journeys/day/${day}/evidence`),
        get(`${base}/practitioners/evidence`),
        get(`${base}/clinical-proof`),
        get(`/clinical/visits/${visitId}/journey/clinical-plan`),
        get(`${base}/occupancy/evidence`),
      ]);
      const readiness = record(facility.readiness);
      requireVerified(facility.facilityId === actor.facilityId && readiness.facilityDayEnumerationComplete === true,
        'FACILITY_DAY_NOT_VERIFIED');
      const pending = facility.pendingVisitIds;
      requireVerified(
        Array.isArray(pending) &&
        pending.length > 0 &&
        pending.length <= 12 &&
        pending.every(
          (id) =>
            typeof id === 'string' &&
            /^[0-9a-f]{24}$/.test(id)
        ) &&
        pending.includes(visitId),
        'TARGET_JOURNEY_NOT_PENDING'
      );
      const blockers = readiness.blockers;
      requireVerified(Array.isArray(blockers) && blockers.every(x => typeof x === 'string' && IGNORE_LEGACY_BLOCKERS.has(x)),
        'FACILITY_DAY_BLOCKED');
      requireVerified(practitioner.s2SourceHash === snapshot.sourceHash &&
        record(practitioner.readiness).practitionerProofComplete === true,
        'S1_PRACTITIONER_PROOF_INVALID');
      requireVerified(occupancy.s2SourceHash === snapshot.sourceHash && occupancy.occupancyComplete === true &&
        occupancy.status === 'VERIFIED', 'S2_OCCUPANCY_NOT_VERIFIED');
      requireVerified(occupancy.patientAvailability, 'PATIENT_AVAILABILITY_MISSING');
      patientProofs.set(visitId,occupancy.patientAvailability);
      requireVerified(clinicalProof.status === 'VERIFIED' && Array.isArray(clinicalProof.blockers) &&
        clinicalProof.blockers.length === 0, 'S2_S3_CLINICAL_PROOF_NOT_VERIFIED');
      requireVerified(clinicalPlanRead.status === 'APPROVED', 'S3_PLAN_NOT_APPROVED');
      const plan = record(clinicalPlanRead.plan);
      requireVerified(plan.visitId === visitId && plan.facilityId === actor.facilityId &&
        Array.isArray(plan.steps) && plan.steps.length === clinicalProof.stepCount,
        'S3_PLAN_CONTENT_MISMATCH');
      const steps = snapshot.steps as Array<{ specialtyId: string; kind: 'PRIMARY' | 'ADDITIONAL' }>;
      const extras = new Set(steps.filter(s => s.kind === 'ADDITIONAL').map(s => s.specialtyId));
      requireVerified(extras.size > 0, 'NO_ADDITIONAL_SPECIALTY');
      const resources = (snapshot.resources as Array<{ scheduleId: string; specialtyId: string;[key: string]: unknown }>)
        .filter(r => extras.has(r.specialtyId));
      requireVerified(resources.length > 0, 'MISSING_ADDITIONAL_SPECIALTY_SCHEDULE');
      const available = record(occupancy.slotWindowsByScheduleId);
      for (const resource of resources) {
        requireVerified(Array.isArray(available[resource.scheduleId]),
          `MISSING_SLOT_EVIDENCE:${resource.scheduleId}`);
      }
      // Reject stale evidence and mismatched specialist proof through D3.3's strict compiler.
      const batch: JourneyPlanningEvidenceBatch = {
        nowLocal: localNow(), facilityDayEnumerationComplete: true,
        snapshots: [{
          schemaVersion: String(snapshot.schemaVersion), generatedAt: String(snapshot.generatedAt),
          facilityId: actor.facilityId, serviceDate: day, timeZone: String(snapshot.timeZone),
          sourceHash: String(snapshot.sourceHash),
          request: {
            visitId, status: String(record(snapshot.request).status),
            primarySpecialtyId: String(record(snapshot.request).primarySpecialtyId),
          },
          primaryVisit: {
            status: String(record(snapshot.primaryVisit).status),
            checkedInAt: record(snapshot.primaryVisit).checkedInAt as string | null,
          },
          steps: steps.map(s => ({ specialtyId: s.specialtyId, kind: s.kind })),
          resources: resources.filter(r => (available[r.scheduleId] as unknown[]).length > 0).map(r => ({
            scheduleId: r.scheduleId, scheduleVersion: Number(r.scheduleVersion),
            doctorId: String(r.doctorId), roomId: String(r.roomId),
            roomVersion: Number(r.roomVersion), specialtyId: r.specialtyId,
            windows: available[r.scheduleId] as Array<{ startMinute: number; endMinute: number }>,
            strictSlotWindows: true,
          })),
        }],
        clinicalPlans: [plan as unknown as JourneyPlanningEvidenceBatch['clinicalPlans'][number]],
        practitioners: practitioner.practitioners as JourneyPlanningEvidenceBatch['practitioners'],
        occupancy: occupancy.occupancy as JourneyPlanningEvidenceBatch['occupancy'],
      };
      // Only batch mode reads the patient binding, through the existing authorized endpoint.
      const request = allPending ? await get(`${base}/request`) : null;
      if (allPending) requireVerified(request?.visitId === visitId && request.serviceDate === day &&
        typeof request.patientId === 'string' && /^[a-f0-9]{24}$/.test(request.patientId), 'PATIENT_BINDING_INVALID');
      return {batch, day, facility, facilityHash: String(facility.sourceHash ?? ''), patientId: String(request?.patientId ?? '')};
      };
      const first = await collect(visitId);
      const day = first.day;
      let batch = first.batch;
      let visitIds = [visitId];
      const unchanged = async () => {
        const latest = await get(`/access/journeys/day/${day}/evidence`);
        requireVerified(latest.facilityId === actor.facilityId && latest.sourceHash === first.facilityHash &&
          record(latest.readiness).facilityDayEnumerationComplete === true, 'FACILITY_DAY_CHANGED');
      };
      if (allPending) {
        visitIds = first.facility.pendingVisitIds as string[];
        requireVerified(visitIds.length >= 2 && visitIds.length <= 4, 'BATCH_REQUIRES_2_TO_4_PENDING_VISITS');
        // All visits must pass the original S3 doctor-only read. No delegation or permission bypass.
        const others = await Promise.allSettled(visitIds.filter(id => id !== visitId).map(collect));
        const rows: CollectedJourneyEvidence[] = [first];
        for (const item of others) {
          requireVerified(item.status === 'fulfilled', 'BATCH_EVIDENCE_NOT_AUTHORIZED_OR_UNAVAILABLE');
          rows.push(item.value);
        }
        await unchanged();
        try { batch = mergeJourneyEvidenceV3(rows, visitIds, localNow()); }
        catch (error) { throw new CatalogError('INVALID_INPUT', `AI_JOURNEY_BLOCKED:${error instanceof Error ? error.message : 'BATCH_EVIDENCE_INVALID'}`); }
      }
      const compiled = buildJourneyPreviewScenario(batch);
      requireVerified(compiled.status === 'PREVIEW_INPUT_READY',
        `D33_${compiled.status === 'BLOCKED' ? compiled.blockers.join(',') : 'UNKNOWN'}`);
      let scenario:ResearchScenario;
      try{scenario=attachPatientAvailability(compiled.scenario,patientProofs,actor.facilityId,day,localNow());}
      catch(error){throw new CatalogError('INVALID_INPUT',`AI_JOURNEY_BLOCKED:${error instanceof Error?error.message:'PATIENT_AVAILABILITY_INVALID'}`);}
      const output = await solveScenario(scenario);
      requireVerified(output.scenarioId === scenario.scenarioId && output.previewOnly === true &&
        output.readyForApply === false && output.writesS2 === false, 'UNTRUSTED_SOLVER_RESULT');
      const result = record(output.result);
      const comparison = record(output.comparison);
      requireVerified(comparison.schemaVersion === 'shms.ai.paired-evaluation.v2' &&
        comparison.cpSatStatus === result.status && comparison.noWrites === true &&
        typeof comparison.scenarioSha256 === 'string' && /^[a-f0-9]{64}$/.test(comparison.scenarioSha256),
        'UNVERIFIED_COMPARISON');
      requireVerified(result.scenarioId === scenario.scenarioId &&
        ['OPTIMAL', 'FEASIBLE', 'INFEASIBLE', 'UNKNOWN'].includes(String(result.status)),
        'UNEXPECTED_SOLVER_STATUS');
      if (allPending) await unchanged();
      return {
        status: result.status,
        visitId, facilityId: actor.facilityId, serviceDate: day,
        previewOnly: true, readyForApply: false, writesS2: false,
        scenarioId: scenario.scenarioId,
        schedule: Array.isArray(result.schedule) ? result.schedule : [],
        patientMetrics: Array.isArray(result.patientMetrics) ? result.patientMetrics : [],
        provenance: compiled.provenance,
        comparison,
        scope: allPending ? 'MULTI_VISIT_READ_ONLY' as const : 'SINGLE_VISIT_REMAINING_EXAM_STEPS' as const,
        visitIds,
        patientCount: visitIds.length,
        note: 'Bản xem trước chỉ đọc. Không đặt chỗ hay tạo lượt khám.',
      };
    } finally { this.busy = false; }
  }
}
