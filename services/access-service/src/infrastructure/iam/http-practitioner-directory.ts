import type { CatalogActor } from '../../application/ports/catalog-authorization.port.js';
import type { PractitionerDirectory, PractitionerQuery, PractitionerView } from '../../application/ports/doctor-schedule.repository.js';
import type { IamCatalogConfig } from './http-catalog-authorization.js';
import { CatalogError } from '../../application/errors/catalog.error.js';
function object(v: unknown): v is Record<string,unknown> {return !!v && typeof v === 'object' && !Array.isArray(v);}
function id(v: unknown): v is string {return typeof v === 'string' && /^[a-f0-9]{24}$/.test(v);}
function practitioner(v: unknown): PractitionerView {
  if (!object(v) || !id(v.practitionerId) || typeof v.staffCode !== 'string' || !v.staffCode || v.staffCode.length>100 || typeof v.fullName !== 'string' || !v.fullName || v.fullName.length>200 ||
    (v.departmentId !== null && !id(v.departmentId)) || !Array.isArray(v.specialtyIds) || v.specialtyIds.length>100 || !v.specialtyIds.every(id) ||
    new Set(v.specialtyIds).size !== v.specialtyIds.length || typeof v.staffVersion !== 'number' || !Number.isSafeInteger(v.staffVersion) || v.staffVersion<0) throw new Error('Invalid practitioner DTO');
  return {practitionerId:v.practitionerId,staffCode:v.staffCode,fullName:v.fullName,departmentId:v.departmentId as string|null,specialtyIds:v.specialtyIds as string[],staffVersion:v.staffVersion};
}
export class HttpPractitionerDirectory implements PractitionerDirectory {
  constructor(private readonly config: IamCatalogConfig) {}
  private async call(token: string, actor: CatalogActor, permission: string, input: object): Promise<unknown> {
    try {
      const response = await fetch(`${this.config.baseUrl}/internal/s2/scheduling/practitioners`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(this.config.timeoutMs),
        headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,'X-SHMS-Service-Key':this.config.sharedKey},body:JSON.stringify({...input,permission})});
      if (!response.body || !response.headers.get('content-type')?.includes('application/json')) throw new Error('Missing IAM JSON');
      const reader = response.body.getReader(), chunks:Uint8Array[] = []; let size = 0;
      try {for (;;) {const {done,value} = await reader.read();if (done) break;size+=value.length;if(size>131072){await reader.cancel();throw new Error('IAM body too large');}chunks.push(value);}}
      finally {reader.releaseLock();}
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const code = object(body) && object(body.error) ? body.error.code : null;
      if (response.status === 401 && (code === 'INVALID_ACCESS_TOKEN' || code === 'ACCESS_TOKEN_EXPIRED' || code === 'AUTHENTICATION_REQUIRED')) throw new CatalogError(code,'Phiên đăng nhập không hợp lệ');
      if (response.status === 403 && code === 'FORBIDDEN') throw new CatalogError('FORBIDDEN','Không có quyền lập lịch');
      if (response.status === 422 && code === 'PRACTITIONER_NOT_ELIGIBLE') throw new CatalogError('INVALID_REFERENCE','Bác sĩ phải ACTIVE, cùng cơ sở và có chuyên khoa được chọn');
      if (response.status !== 200 || !object(body) || !object(body.data)) throw new Error('IAM directory unavailable');
      const d = body.data;
      if (d.contractVersion !== 1 || !object(d.actor) || d.actor.contractVersion !== 1 || d.actor.allowed !== true || d.actor.permission !== permission ||
        d.actor.accountId !== actor.accountId || d.actor.staffId !== actor.staffId || d.actor.facilityId !== actor.facilityId) throw new Error('IAM scope changed');
      return d.result;
    } catch (e: unknown) {if (e instanceof CatalogError) throw e;throw new CatalogError('IAM_UNAVAILABLE','Chưa thể xác minh bác sĩ với IAM');}
  }
  async list(token: string, actor: CatalogActor, query: PractitionerQuery) {
    const result = await this.call(token,actor,'apt.schedule.read',{operation:'LIST',query});
    try {
      if (!object(result) || !Array.isArray(result.items) || result.items.length>query.limit || result.page!==query.page || result.limit!==query.limit || typeof result.hasMore!=='boolean') throw new Error('Invalid page');
      const items = result.items.map(practitioner);
      if (query.specialtyId && items.some(d=>!d.specialtyIds.includes(query.specialtyId!))) throw new Error('Wrong specialty');
      return {items,page:query.page,limit:query.limit,hasMore:result.hasMore};
    } catch {throw new CatalogError('IAM_UNAVAILABLE','Hợp đồng danh sách bác sĩ không hợp lệ');}
  }
  private async checkWithPermission(
    token: string,
    actor: CatalogActor,
    permission: string,
    practitionerId: string,
    specialtyId: string,
  ): Promise<PractitionerView> {
    const result = await this.call(token, actor, permission, {
      operation: 'CHECK', practitionerId, specialtyId,
    });
    try {
      const d = practitioner(result);
      if (d.practitionerId !== practitionerId || !d.specialtyIds.includes(specialtyId))
        throw new Error('Wrong practitioner');
      return d;
    } catch {
      throw new CatalogError('IAM_UNAVAILABLE', 'Hợp đồng xác minh bác sĩ không hợp lệ');
    }
  }

  async check(
    token: string,
    actor: CatalogActor,
    permission: 'apt.schedule.create'|'apt.schedule.update'|'apt.schedule.publish'|'apt.slot.generate'|'apt.slot.unblock'|'apt.appointment.create'|'apt.journey.apply'|'apt.appointment.reschedule'|'apt.appointment.check-in',
    practitionerId: string,
    specialtyId: string,
  ): Promise<PractitionerView> {
    return this.checkWithPermission(token, actor, permission, practitionerId, specialtyId);
  }

  /** D3.4b: reuse the same S1 CHECK endpoint; no Scheduling WRITE permission. */
  async checkJourney(
    token: string,
    actor: CatalogActor,
    practitionerId: string,
    specialtyId: string,
  ): Promise<PractitionerView> {
    return this.checkWithPermission(token, actor, 'vis.visit.read', practitionerId, specialtyId);
  }

}
