import type { CatalogAuthorizationPort } from '../ports/catalog-authorization.port.js';
import type { CatalogReadRepository } from '../ports/catalog-read.repository.js';
import type { DoctorScheduleRepository, PractitionerDirectory, ScheduleCommand, PractitionerView } from '../ports/doctor-schedule.repository.js';
import type { S2CatalogPermission } from '../../domain/catalog/catalog-permisstion.js';
import { CatalogError } from '../errors/catalog.error.js';
import { mutationId } from '../validation/catalog-mutation.js';
import { parseScheduleCreate, parseScheduleUpdate, parseScheduleAction, parseScheduleQuery, parsePractitionerQuery, parsePreview, strictObject } from '../validation/doctor-schedule-input.js';
import { expandSchedule } from '../../domain/scheduling/doctor-schedule.js';
export class DoctorScheduleUseCases {
  constructor(private readonly authorization: CatalogAuthorizationPort,
    private readonly facilities: Pick<CatalogReadRepository,'findFacility'>,
    private readonly practitioners: PractitionerDirectory,
    private readonly repository: DoctorScheduleRepository) {}
  private async scope(token: string, permission: S2CatalogPermission) {
    const a = await this.authorization.authorize(token,permission);
    const actor = {accountId:mutationId(a.accountId),staffId:mutationId(a.staffId),facilityId:mutationId(a.facilityId)};
    const facility = await this.facilities.findFacility(actor.facilityId);
    if (!facility || facility.status !== 'ACTIVE') throw new CatalogError('FACILITY_NOT_AVAILABLE','Cơ sở chưa hoạt động');
    return actor;
  }
  async listPractitioners(token: string, query: unknown) {
    const actor = await this.scope(token,'apt.schedule.read');
    return this.practitioners.list(token,actor,parsePractitionerQuery(query));
  }
  async list(token: string, query: unknown) {
    const actor = await this.scope(token,'apt.schedule.read');
    return this.repository.list(actor.facilityId,parseScheduleQuery(query));
  }
  private async load(facilityId: string, id: unknown) {
    const item = await this.repository.findById(facilityId,mutationId(id));
    if (!item) throw new CatalogError('SCHEDULE_NOT_FOUND','Không tìm thấy lịch trong cơ sở');
    return item;
  }
  async detail(token: string, id: unknown, query: unknown) {
    const actor = await this.scope(token,'apt.schedule.read'); strictObject(query,[]);
    return this.load(actor.facilityId,id);
  }
  async preview(token: string, id: unknown, query: unknown) {
    const actor = await this.scope(token,'apt.schedule.read');
    const range = parsePreview(query), schedule = await this.load(actor.facilityId,id);
    return {scheduleId:schedule.id,version:schedule.version,status:schedule.status,timeZone:schedule.timeZone,
      ...range,bookable:false as const,intervals:expandSchedule(schedule,schedule.timeZone,range)};
  }
  async review(token: string, body: unknown) {
    const b = strictObject(body,['kind','scheduleId','input']);
    if (b.kind === 'CREATE') {
      const actor = await this.scope(token,'apt.schedule.create');
      if (b.scheduleId !== undefined) throw new CatalogError('INVALID_INPUT','CREATE không nhận scheduleId');
      const command = parseScheduleCreate(b.input);
      const doctor = await this.practitioners.check(token,actor,'apt.schedule.create',command.practitionerId,command.specialtyId);
      return this.repository.review(actor,command,doctor);
    }
    if (b.kind === 'UPDATE') {
      const actor = await this.scope(token,'apt.schedule.update');
      const command = {operation:'UPDATE' as const,id:mutationId(b.scheduleId),...parseScheduleUpdate(b.input)};
      const current = await this.load(actor.facilityId,command.id);
      if (current.version !== command.expectedVersion) throw new CatalogError('VERSION_CONFLICT','Lịch đã thay đổi; tải lại phiên bản mới');
      const doctor = await this.practitioners.check(token,actor,'apt.schedule.update',current.practitionerId,current.specialtyId);
      return this.repository.review(actor,command,doctor);
    }
    throw new CatalogError('INVALID_INPUT','kind phải là CREATE hoặc UPDATE');
  }
  async create(token: string, body: unknown, correlationId: string) {
    const actor = await this.scope(token,'apt.schedule.create'), command = parseScheduleCreate(body);
    const doctor = await this.practitioners.check(token,actor,'apt.schedule.create',command.practitionerId,command.specialtyId);
    // Không gọi IAM bên trong callback transaction có thể được MongoDB thử lại.
    return this.repository.mutate(actor,command,doctor,correlationId);
  }
  async update(token: string, id: unknown, body: unknown, correlationId: string) {
    const actor = await this.scope(token,'apt.schedule.update');
    const command: ScheduleCommand = {operation:'UPDATE',id:mutationId(id),...parseScheduleUpdate(body)};
    const current = await this.load(actor.facilityId,command.id);
    const doctor = await this.practitioners.check(token,actor,'apt.schedule.update',current.practitionerId,current.specialtyId);
    return this.repository.mutate(actor,command,doctor,correlationId);
  }
  async action(operation: 'PUBLISH'|'SUSPEND'|'EXPIRE', token: string, id: unknown, body: unknown, correlationId: string) {
    const permission = {PUBLISH:'apt.schedule.publish',SUSPEND:'apt.schedule.suspend',EXPIRE:'apt.schedule.expire'} as const;
    const actor = await this.scope(token,permission[operation]);
    const command: ScheduleCommand = {operation,id:mutationId(id),...parseScheduleAction(body)};
    let doctor: PractitionerView|null = null;
    if (operation === 'PUBLISH') {
      const current = await this.load(actor.facilityId,command.id);
      doctor = await this.practitioners.check(token,actor,'apt.schedule.publish',current.practitionerId,current.specialtyId);
    }
    return this.repository.mutate(actor,command,doctor,correlationId);
  }
}
