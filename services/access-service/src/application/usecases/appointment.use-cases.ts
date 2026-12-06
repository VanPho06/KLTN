import type { CatalogAuthorizationPort } from '../ports/catalog-authorization.port.js';
import type { CatalogReadRepository } from '../ports/catalog-read.repository.js';
import type { PractitionerDirectory } from '../ports/doctor-schedule.repository.js';
import type { AppointmentSlotRepository } from '../ports/appointment-slot.repository.js';
import type { AppointmentRepository, BookingPatientDirectory } from '../ports/appointment.repository.js';
import type { S2CatalogPermission } from '../../domain/catalog/catalog-permisstion.js';
import { CatalogError } from '../errors/catalog.error.js';
import { assertAssignedDoctor, scopeAppointmentQuery } from './front-desk-scope.js';
import { mutationId } from '../validation/catalog-mutation.js';
import { strictObject } from '../validation/doctor-schedule-input.js';
import { parseAppointmentCreate, parseAppointmentCancel, parseAppointmentQuery } from '../validation/appointment-input.js';
export class AppointmentUseCases {
  constructor(
    private readonly authorization: CatalogAuthorizationPort,
    private readonly facilities: Pick<CatalogReadRepository, 'findFacility'>,
    private readonly patients: BookingPatientDirectory,
    private readonly doctors: PractitionerDirectory,
    private readonly slots: Pick<AppointmentSlotRepository, 'findById'>,
    private readonly appointments: AppointmentRepository,
  ) {}
  private async scope(token: string, permission: S2CatalogPermission) {
    const a = await this.authorization.authorize(token, permission);
    const actor = { accountId: mutationId(a.accountId), staffId: mutationId(a.staffId), facilityId: mutationId(a.facilityId), ...(a.jobType?{jobType:a.jobType}:{}) };
    const facility = await this.facilities.findFacility(actor.facilityId);
    if (!facility || facility.status !== 'ACTIVE' || !facility.timezone) throw new CatalogError('FACILITY_NOT_AVAILABLE', 'Cơ sở chưa hoạt động');
    return { actor, timeZone: facility.timezone };
  }
  async patient(token: string, id: unknown, query: unknown) {
    const { actor } = await this.scope(token, 'apt.appointment.create'); strictObject(query, []);
    return this.patients.check(token, actor, mutationId(id));
  }
  async create(token: string, body: unknown, key: unknown, correlationId: string) {
    const { actor } = await this.scope(token, 'apt.appointment.create');
    const command = parseAppointmentCreate(body, key);
    const old = await this.appointments.replay(actor, command);
    if (old) return old; // Lịch đã hủy vẫn replay kết quả TẠO cũ; không đặt lại.
    const slot = await this.slots.findById(actor.facilityId, command.slotId);
    if (!slot) throw new CatalogError('SLOT_NOT_FOUND', 'Không tìm thấy slot trong cơ sở');
    const patient = await this.patients.check(token, actor, command.patientId);
    const doctor = await this.doctors.check(token, actor, 'apt.appointment.create', slot.practitionerId, slot.specialtyId);
    return this.appointments.create(actor, command, patient, doctor, correlationId);
  }
  async cancel(token: string, id: unknown, body: unknown, correlationId: string) {
    const { actor } = await this.scope(token, 'apt.appointment.cancel');
    return this.appointments.cancel(actor, { appointmentId: mutationId(id), ...parseAppointmentCancel(body) }, correlationId);
  }
  async noShow(token: string, id: unknown, body: unknown, correlationId: string) {
    const { actor } = await this.scope(token, 'apt.appointment.no-show');
    return this.appointments.cancel(actor, { appointmentId: mutationId(id), ...parseAppointmentCancel(body), outcome: 'NO_SHOW' }, correlationId);
  }
  async detail(token: string, id: unknown, query: unknown) {
    const { actor } = await this.scope(token, 'apt.appointment.read'); strictObject(query, []);
    const item = await this.appointments.findById(actor.facilityId, mutationId(id));
    if (!item) throw new CatalogError('APPOINTMENT_NOT_FOUND', 'Không tìm thấy lịch hẹn trong cơ sở');
    assertAssignedDoctor(actor, item.practitionerId);
    return item;
  }
  async list(token: string, query: unknown) {
    const { actor, timeZone } = await this.scope(token, 'apt.appointment.read');
    const parsed = scopeAppointmentQuery(actor, parseAppointmentQuery(query, timeZone));
    if (!parsed.search) return { ...await this.appointments.list(actor.facilityId, parsed), timeZone };
    if (!this.patients.searchForAppointments) throw new CatalogError('IAM_UNAVAILABLE', 'Chưa thể tìm hồ sơ người bệnh');
    const matches = await this.patients.searchForAppointments(token, actor, parsed.search);
    const byId = new Map(matches.map(m => [m.patientId, m]));
    const result = await this.appointments.list(actor.facilityId, { ...parsed, searchPatientIds: [...byId.keys()] });
    return { ...result, items: result.items.map(item => {
      const match = byId.get(item.patientId);
      return match ? { ...item, searchMatch: { fullName: match.fullName, phoneHint: match.phoneHint } } : item;
    }), timeZone };
  }
}
