import type { BookingPatient, BookingPatientDirectory, BookingPatientPermission } from '../../application/ports/appointment.repository.js';
import type { CatalogActor } from '../../application/ports/catalog-authorization.port.js';
import type { IamCatalogConfig } from './http-catalog-authorization.js';
import { CatalogError } from '../../application/errors/catalog.error.js';
function object(v: unknown): v is Record<string, unknown> { return !!v && typeof v === 'object' && !Array.isArray(v); }
import { searchAppointmentPatientDirectory } from './http-appointment-patient-search.js';
export class HttpBookingPatientDirectory implements BookingPatientDirectory {
  constructor(private readonly config: IamCatalogConfig) {}
  searchForAppointments(token: string, actor: CatalogActor, term: string) {
    return searchAppointmentPatientDirectory(this.config, token, actor, term);
  }
  async check(token: string, actor: CatalogActor, patientId: string, permission: BookingPatientPermission = 'apt.appointment.create'): Promise<BookingPatient> {
    try {
      const response = await fetch(`${this.config.baseUrl}/internal/s2/scheduling/patients/check`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(this.config.timeoutMs),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-SHMS-Service-Key': this.config.sharedKey },
        body: JSON.stringify({ patientId, permission }),
      });
      if (!response.body || !response.headers.get('content-type')?.includes('application/json')) throw new Error('Missing IAM JSON');
      const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
      try {
        for (;;) { const { done, value } = await reader.read(); if (done) break;
          size += value.length; if (size > 8192) { await reader.cancel(); throw new Error('IAM body too large'); } chunks.push(value); }
      } finally { reader.releaseLock(); }
      const b: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const code = object(b) && object(b.error) ? b.error.code : null;
      if (response.status === 401 && ['INVALID_ACCESS_TOKEN', 'ACCESS_TOKEN_EXPIRED', 'AUTHENTICATION_REQUIRED'].includes(String(code))) throw new CatalogError('AUTHENTICATION_REQUIRED', 'Phiên đăng nhập không hợp lệ');
      if (response.status === 403 && code === 'FORBIDDEN') throw new CatalogError('FORBIDDEN', 'Không có quyền thực hiện thao tác với lịch hẹn');
      if (response.status === 422 && code === 'PATIENT_NOT_ELIGIBLE') throw new CatalogError('PATIENT_NOT_ELIGIBLE', 'Chọn hồ sơ ACTIVE trong đúng cơ sở; không dùng hồ sơ đã hợp nhất');
      if (response.status !== 200 || !object(b) || !object(b.data)) throw new Error('Invalid IAM response');
      const d = b.data;
      if (d.contractVersion !== 1 || !object(d.actor) || d.actor.contractVersion !== 1 || d.actor.allowed !== true ||
        d.actor.permission !== permission || d.actor.accountId !== actor.accountId || d.actor.staffId !== actor.staffId || d.actor.facilityId !== actor.facilityId || !object(d.result)) throw new Error('IAM scope changed');
      const p = d.result;
      if (p.patientId !== patientId || typeof p.patientCode !== 'string' || !p.patientCode.trim() || p.patientCode.length > 100 ||
        typeof p.fullName !== 'string' || !p.fullName.trim() || p.fullName.length > 200 ||
        typeof p.patientVersion !== 'number' || !Number.isSafeInteger(p.patientVersion) || p.patientVersion < 0 || p.patientVersion > 2147483647) throw new Error('Invalid patient DTO');
      return { patientId, patientCode: p.patientCode, fullName: p.fullName, patientVersion: p.patientVersion };
    } catch (e: unknown) {
      if (e instanceof CatalogError) throw e;
      throw new CatalogError('IAM_UNAVAILABLE', 'Chưa thể xác minh người bệnh với S1');
    }
  }
}
