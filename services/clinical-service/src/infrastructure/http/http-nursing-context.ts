import type { AccessContextConfig } from './http-clinical-context.js';

import type {
  NursingContext,
  NursingContextPort,
  NursingIntent,
} from '../../application/ports/nursing-intake.port.js';

import { ClinicalError } from '../../application/errors/clinical.error.js';

function obj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function oid(v: unknown): v is string {
  return typeof v === 'string' && /^[0-9a-f]{24}$/i.test(v);
}

function validText(v: unknown, max: number): v is string {
  return typeof v === 'string' &&
    v.length <= max &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v);
}

async function boundedJson(res: Response): Promise<unknown> {
  if (!res.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Non-JSON response');
  }

  const raw = await res.text();

  if (raw.length > 32768) {
    throw new Error('Oversize context');
  }

  return JSON.parse(raw) as unknown;
}

export class HttpNursingContext implements NursingContextPort {
  constructor(
    private readonly config: AccessContextConfig,
  ) {}

  async resolve(
    token: string,
    visitId: string,
    intent: NursingIntent,
  ): Promise<NursingContext> {
    const perm =
      intent === 'NURSING_READ'
        ? 'cln.nursing.read'
        : intent === 'NURSING_WRITE'
          ? 'cln.nursing.write'
          : 'cln.nursing.review';

    const expectedJob =
      intent === 'NURSING_DOCTOR_READ' ? 'DOCTOR' : 'NURSE';

    try {
      const res = await fetch(
        `${this.config.baseUrl}/internal/s3/visits/${visitId}/clinical-context?intent=${intent}`,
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

      const body = await boundedJson(res);

      if (res.status !== 200) {
        const code = obj(body) && obj(body.error)
          ? body.error.code
          : null;

        if (
          res.status === 401 &&
          [
            'AUTHENTICATION_REQUIRED',
            'INVALID_ACCESS_TOKEN',
            'ACCESS_TOKEN_EXPIRED',
          ].includes(String(code))
        ) {
          throw new ClinicalError(
            'AUTHENTICATION_REQUIRED',
            'Phiên đăng nhập không hợp lệ',
          );
        }

        if (res.status === 403 && code === 'FORBIDDEN') {
          throw new ClinicalError(
            'FORBIDDEN',
            'Không đủ quyền điều dưỡng/lâm sàng',
          );
        }

        if (res.status === 404 && code === 'VISIT_NOT_FOUND') {
          throw new ClinicalError(
            'VISIT_NOT_FOUND',
            'Không tìm thấy lượt khám thuộc phạm vi được phép',
          );
        }

        if (
          res.status === 409 &&
          (
            code === 'INVALID_VISIT_STATE' ||
            code === 'FACILITY_NOT_AVAILABLE' ||
            code === 'VISIT_DATA_INCONSISTENT'
          )
        ) {
          throw new ClinicalError(
            code,
            'Trạng thái lượt khám/cơ sở không phù hợp',
          );
        }

        throw new Error('Unexpected status');
      }

      if (!obj(body) || !obj(body.data)) {
        throw new Error('Bad contract');
      }

      const data = body.data;
      const a = data.actor;
      const v = data.visit;

      if (
        data.contractVersion !== 1 ||
        data.permission !== perm ||
        !obj(a) ||
        !obj(v) ||
        !obj(v.patientSnapshot) ||
        a.jobType !== expectedJob ||
        !oid(a.accountId) ||
        !oid(a.staffId) ||
        !oid(a.facilityId) ||
        !oid(v.id) ||
        v.id !== visitId ||
        v.facilityId !== a.facilityId ||
        !oid(v.patientId) ||
        !oid(v.doctorId) ||
        !Number.isSafeInteger(v.version) ||
        !validText(v.visitCode, 100) ||
        !validText(v.patientSnapshot.fullName, 200) ||
        !validText(v.patientSnapshot.patientCode, 100) ||
        (
          intent === 'NURSING_DOCTOR_READ' &&
          v.doctorId !== a.staffId
        ) ||
        (
          !['WAITING', 'IN_EXAMINATION'].includes(String(v.status)) &&
          intent !== 'NURSING_DOCTOR_READ'
        )
      ) {
        throw new Error('Bad nursing contract');
      }

      return {
        actor: a as unknown as NursingContext['actor'],
        visit: v as unknown as NursingContext['visit'],
      };
    } catch (error) {
      if (error instanceof ClinicalError) {
        throw error;
      }

      throw new ClinicalError(
        'ACCESS_UNAVAILABLE',
        'Chưa xác thực được quyền/lượt khám với S2',
      );
    }
  }
}