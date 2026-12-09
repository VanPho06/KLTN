import type { SchedulingPractitionerRepository, SchedulingPractitionerQuery } from '../ports/scheduling-practitioner.repository.js';
import type { AuthorizeS2CatalogUseCase } from './authorize-s2-catalog.use-case.js';
export class SchedulingDirectoryError extends Error {
  constructor(public readonly code: 'INVALID_DIRECTORY_REQUEST'|'PRACTITIONER_NOT_ELIGIBLE', message: string) {super(message);this.name='SchedulingDirectoryError';}
}
function bad(): never {throw new SchedulingDirectoryError('INVALID_DIRECTORY_REQUEST','Yêu cầu danh sách bác sĩ không hợp lệ');}
function obj(v: unknown, keys: string[]): Record<string,unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).some(k=>!keys.includes(k))) bad();
  return v as Record<string,unknown>;
}
function id(v: unknown): string {if (typeof v !== 'string' || !/^[a-f0-9]{24}$/i.test(v)) bad();return v.toLowerCase();}
export class SchedulingPractitionerUseCase {
  constructor(private readonly authorize: Pick<AuthorizeS2CatalogUseCase,'execute'>, private readonly repository: SchedulingPractitionerRepository) {}
  async execute(token: string, input: unknown) {
    const b = obj(input,['operation','permission','query','practitionerId','specialtyId']);
    if (b.operation === 'LIST') {
      obj(input,['operation','permission','query']); if (b.permission !== 'apt.schedule.read') bad();
      const q = obj(b.query,['page','limit','q','specialtyId']);
      if (!Number.isInteger(q.page) || Number(q.page)<1 || Number(q.page)>1000 || !Number.isInteger(q.limit) || Number(q.limit)<1 || Number(q.limit)>20) bad();
      const query: SchedulingPractitionerQuery = {page:Number(q.page),limit:Number(q.limit)};
      if (q.q !== undefined) {if (typeof q.q !== 'string' || !q.q.trim() || q.q.length>100 || /[\u0000-\u001f]/.test(q.q)) bad();query.q=q.q.trim();}
      if (q.specialtyId !== undefined) query.specialtyId=id(q.specialtyId);
      const actor = await this.authorize.execute(token,'apt.schedule.read');
      return {contractVersion:1,actor,result:await this.repository.list(actor.facilityId,query)};
    }
    obj(input,['operation','permission','practitionerId','specialtyId']);
    if (b.operation !== 'CHECK' || (b.permission !== 'apt.schedule.create' && b.permission !== 'apt.schedule.update' && b.permission !== 'apt.schedule.publish' && b.permission !== 'apt.slot.generate' && b.permission !== 'apt.slot.unblock' && b.permission !== 'apt.appointment.create' && b.permission !== 'apt.journey.apply' && b.permission !== 'apt.appointment.reschedule' && b.permission !== 'apt.appointment.check-in' && b.permission !== 'vis.visit.read')) bad();
    const practitionerId = id(b.practitionerId), specialtyId = id(b.specialtyId);
    const actor = await this.authorize.execute(token,b.permission);
    const doctor = await this.repository.findEligible(actor.facilityId,practitionerId,specialtyId);
    if (!doctor) throw new SchedulingDirectoryError('PRACTITIONER_NOT_ELIGIBLE','Bác sĩ chưa ACTIVE, không thuộc cơ sở hoặc chưa có chuyên khoa được chọn');
    return {contractVersion:1,actor,result:doctor};
  }
}
