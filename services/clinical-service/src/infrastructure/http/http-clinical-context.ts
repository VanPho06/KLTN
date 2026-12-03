import type {
  ClinicalContextPort,
  ClinicalContext,
  ClinicalIntent,
} from '../../application/ports/clinical-context.port.js';
import {
  ClinicalError,
  type ClinicalErrorCode,
} from '../../application/errors/clinical.error.js';
export interface AccessContextConfig {
  baseUrl: string;
  sharedKey: string;
  timeoutMs: number;
}
function obj(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function id(v: unknown): v is string {
  return typeof v === 'string' && /^[a-f0-9]{24}$/.test(v);
}
function str(v: unknown, max: number): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= max;
}
export function decodeContext(
  body: unknown,
  visitId: string,
  intent: ClinicalIntent,
): ClinicalContext {
  if (!obj(body) || !obj(body.data)) throw new Error('Bad access response');
  const d = body.data,
    a = d.actor,
    v = d.visit;
  if (
    d.contractVersion !== 1 ||
    d.permission !==
      (intent === 'NURSING_READ' ? 'cln.nursing.read'
        : intent === 'NURSING_WRITE' ? 'cln.nursing.write'
        : intent === 'NURSING_DOCTOR_READ' ? 'cln.nursing.review'
        : intent === 'DIAGNOSTIC_CANCEL' ? 'cln.diagnostic.cancel'
        : intent === 'DIAGNOSTIC_ISSUE'
        ? 'cln.diagnostic.issue'
        : intent === 'DIAGNOSTIC_READ'
          ? 'cln.diagnostic.read'
          : intent === 'DIAGNOSTIC_WRITE'
            ? 'cln.diagnostic.write-draft'
            : intent === 'PRESCRIPTION_REPLACE'
              ? 'cln.prescription.replace'
              : intent === 'PRESCRIPTION_REVOKE'
                ? 'cln.prescription.revoke'
                : intent === 'PRESCRIPTION_SIGN'
                  ? 'cln.prescription.sign'
                  : intent === 'PRESCRIPTION_READ'
                    ? 'cln.prescription.read'
                    : intent === 'PRESCRIPTION_WRITE'
                      ? 'cln.prescription.write-draft'
                      : intent === 'AMEND'
                        ? 'cln.record.amend'
                        : intent === 'DIAGNOSIS_READ'
                          ? 'cln.diagnosis.read'
                          : intent === 'DIAGNOSIS_WRITE'
                            ? 'cln.diagnosis.write'
                            : intent === 'HISTORY_READ'
                              ? 'cln.history.read'
                              : intent === 'ALERT_READ'
                                ? 'cln.alert.read'
                                : intent === 'ALERT_CREATE'
                                  ? 'cln.alert.create'
                                  : intent === 'ALERT_UPDATE'
                                    ? 'cln.alert.update'
                                    : intent === 'ALERT_VERIFY'
                                      ? 'cln.alert.verify'
                                      : intent === 'ALERT_RESOLVE'
                                        ? 'cln.alert.resolve'
                                        : intent === 'ALERT_VOID'
                                          ? 'cln.alert.void'
                                          : intent === 'OBSERVATION_READ'
                                            ? 'cln.observation.read'
                                            : intent === 'OBSERVATION_RECORD'
                                              ? 'cln.observation.record'
                                              : intent === 'OBSERVATION_CORRECT'
                                                ? 'cln.observation.correct'
                                                : intent === 'OBSERVATION_VOID'
                                                  ? 'cln.observation.void'
                                                  : intent === 'OPEN'
                                                    ? 'cln.record.open'
                                                    : (intent === 'SAVE_DRAFT' || intent === 'ROOM_WORKFLOW')
                                                      ? 'cln.record.update-draft'
                                                      : intent === 'SIGN'
                                                        ? 'cln.record.sign'
                                                        : 'cln.record.read') ||
    !obj(a) ||
    !obj(v) ||
    !obj(v.patientSnapshot)
  )
    throw new Error('Bad context contract');
  const p = v.patientSnapshot;
  if (
    !id(a.accountId) ||
    !id(a.staffId) ||
    !id(a.facilityId) ||
    !id(v.id) ||
    v.id !== visitId ||
    v.facilityId !== a.facilityId ||
    v.doctorId !== a.staffId ||
    !id(v.patientId) ||
    !id(v.roomId) ||
    !str(v.visitCode, 100) ||
    v.mode !== 'IN_PERSON' ||
    !str(v.status, 40) ||
    !(intent==='ROOM_WORKFLOW'?['WAITING','IN_EXAMINATION','WAITING_RESULTS','CLINICALLY_COMPLETED','CLOSED']:['IN_EXAMINATION','WAITING_RESULTS','CLINICALLY_COMPLETED','CLOSED']).includes(v.status) ||
    // HISTORY_READ follows the readable-state allowlist above; S2 validates completion timestamps.
    (intent === 'OPEN' && v.status !== 'IN_EXAMINATION') ||
    (intent === 'SAVE_DRAFT' && !['IN_EXAMINATION','WAITING_RESULTS'].includes(v.status)) ||
    typeof v.version !== 'number' ||
    !Number.isSafeInteger(v.version) ||
    v.version < 0 ||
    v.version > 2147483647 ||
    !str(v.serviceDate, 10) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(v.serviceDate) ||
    !str(v.timeZone, 100) ||
    !str(p.patientCode, 100) ||
    !str(p.fullName, 200)
  )
    throw new Error('Bad context fields');
  if (new Date(v.serviceDate + 'T00:00:00Z').toISOString().slice(0, 10) !== v.serviceDate)
    throw new Error('Bad service date');
  new Intl.DateTimeFormat('en', { timeZone: v.timeZone });
  return {
    actor: { accountId: a.accountId, staffId: a.staffId, facilityId: a.facilityId },
    visit: {
      id: v.id,
      facilityId: a.facilityId,
      doctorId: a.staffId,
      patientId: v.patientId,
      roomId: v.roomId,
      visitCode: v.visitCode,
      mode: 'IN_PERSON',
      status: v.status,
      version: v.version,
      serviceDate: v.serviceDate,
      timeZone: v.timeZone,
      patientSnapshot: { patientCode: p.patientCode, fullName: p.fullName },
    },
  };
}
async function boundedJson(response: Response): Promise<unknown> {
  if (!response.headers.get('content-type')?.includes('application/json') || !response.body)
    throw new Error('Bad content type');
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 32768) {
        await reader.cancel();
        throw new Error('Oversize context');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}
const upstream: Record<string, { status: number; code: ClinicalErrorCode }> = {
  AUTHENTICATION_REQUIRED: { status: 401, code: 'AUTHENTICATION_REQUIRED' },
  INVALID_ACCESS_TOKEN: { status: 401, code: 'INVALID_ACCESS_TOKEN' },
  ACCESS_TOKEN_EXPIRED: { status: 401, code: 'ACCESS_TOKEN_EXPIRED' },
  FORBIDDEN: { status: 403, code: 'FORBIDDEN' },
  VISIT_NOT_FOUND: { status: 404, code: 'VISIT_NOT_FOUND' },
  INVALID_VISIT_STATE: { status: 409, code: 'INVALID_VISIT_STATE' },
  FACILITY_NOT_AVAILABLE: { status: 409, code: 'FACILITY_NOT_AVAILABLE' },
  VISIT_DATA_INCONSISTENT: { status: 409, code: 'VISIT_DATA_INCONSISTENT' },
  IAM_UNAVAILABLE: { status: 503, code: 'IAM_UNAVAILABLE' },
};
export class HttpClinicalContext implements ClinicalContextPort {
  constructor(private readonly config: AccessContextConfig) {}
  async resolve(
    token: string,
    visitId: string,
    intent: ClinicalIntent,
  ): Promise<ClinicalContext> {
    try {
      const response = await fetch(
        `${this.config.baseUrl}/internal/s3/visits/${encodeURIComponent(visitId)}/clinical-context?intent=${intent}`,
        {
          method: 'GET',
          redirect: 'error',
          signal: AbortSignal.timeout(this.config.timeoutMs),
          headers: {
            Authorization: `Bearer ${token}`,
            'X-SHMS-Service-Key': this.config.sharedKey,
          },
        },
      );
      const body = await boundedJson(response);
      if (response.status !== 200) {
        const code =
          obj(body) && obj(body.error) && typeof body.error.code === 'string'
            ? body.error.code
            : '';
        const known = upstream[code];
        if (known && known.status === response.status)
          throw new ClinicalError(
            known.code,
            known.code === 'INVALID_VISIT_STATE' ? 'Trạng thái lượt khám không cho phép thao tác này.' : known.code === 'VISIT_NOT_FOUND' ? 'Không tìm thấy lượt khám được phân công.' : known.code === 'FORBIDDEN' ? 'Bạn không có quyền thực hiện thao tác này.' : 'Không thể xác minh ngữ cảnh lượt khám; kiểm tra phiên đăng nhập hoặc trạng thái dữ liệu.',
          );
        throw new Error('Unexpected upstream status');
      }
      return decodeContext(body, visitId, intent);
    } catch (e: unknown) {
      if (e instanceof ClinicalError) throw e;
      throw new ClinicalError('ACCESS_UNAVAILABLE', 'Chưa thể xác minh lượt khám với S2');
    }
  }
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
// SHMS Clinical Pause Resume patch: v1
