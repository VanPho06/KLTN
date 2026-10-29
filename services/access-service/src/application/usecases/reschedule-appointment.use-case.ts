import type { CatalogAuthorizationPort } from '../ports/catalog-authorization.port.js';
import type { CatalogReadRepository } from '../ports/catalog-read.repository.js';
import type { BookingPatientDirectory, AppointmentRepository } from '../ports/appointment.repository.js';
import type { AppointmentRescheduleRepository } from '../ports/appointment-reschedule.repository.js';
import type { PractitionerDirectory } from '../ports/doctor-schedule.repository.js';
import type { AppointmentSlotRepository } from '../ports/appointment-slot.repository.js';
import { CatalogError } from '../errors/catalog.error.js';
import { mutationId } from '../validation/catalog-mutation.js';
import { parseRescheduleAppointment } from '../validation/appointment-reschedule-input.js';
export class RescheduleAppointmentUseCase {
  constructor(
    private readonly authorization: CatalogAuthorizationPort,
    private readonly facilities: Pick<CatalogReadRepository, 'findFacility'>,
    private readonly patients: BookingPatientDirectory,
    private readonly doctors: PractitionerDirectory,
    private readonly slots: Pick<AppointmentSlotRepository, 'findById'>,
    private readonly appointments: AppointmentRescheduleRepository & Pick<AppointmentRepository, 'findById'>,
  ) {}
  async execute(token: string, id: unknown, body: unknown, key: unknown, correlationId: string) {
    const a = await this.authorization.authorize(token, 'apt.appointment.reschedule');
    const actor = { accountId: mutationId(a.accountId), staffId: mutationId(a.staffId), facilityId: mutationId(a.facilityId) };
    const facility = await this.facilities.findFacility(actor.facilityId);
    if (!facility || facility.status !== 'ACTIVE' || !facility.timezone) throw new CatalogError('FACILITY_NOT_AVAILABLE', 'Cơ sở chưa hoạt động');
    const command = parseRescheduleAppointment(id, body, key);
    // Replay trước khi kiểm tra trạng thái cũ: sau đổi thành công, lịch cũ đã RESCHEDULED.
    const replay = await this.appointments.replayReschedule(actor, command);
    if (replay) return replay;
    const original = await this.appointments.findById(actor.facilityId, command.appointmentId);
    if (!original) throw new CatalogError('APPOINTMENT_NOT_FOUND', 'Không tìm thấy lịch hẹn trong cơ sở');
    if (original.version !== command.expectedVersion) throw new CatalogError('VERSION_CONFLICT', 'Lịch hẹn đã thay đổi; tải chi tiết mới nhất');
    if (original.status !== 'CONFIRMED') throw new CatalogError('INVALID_APPOINTMENT_STATE', 'Chỉ đổi lịch CONFIRMED chưa tiếp nhận');
    if (original.slotId === command.newSlotId) throw new CatalogError('RESCHEDULE_SAME_SLOT', 'Hãy chọn slot khác với slot hiện tại');
    const target = await this.slots.findById(actor.facilityId, command.newSlotId);
    if (!target) throw new CatalogError('SLOT_NOT_FOUND', 'Không tìm thấy slot đích trong cơ sở');
    const patient = await this.patients.check(token, actor, original.patientId, 'apt.appointment.reschedule');
    const doctor = await this.doctors.check(token, actor, 'apt.appointment.reschedule', target.practitionerId, target.specialtyId);
    // Các điều kiện vẫn được kiểm tra lại trong transaction, sau khi lấy guard S2.
    return this.appointments.reschedule(actor, command, patient, doctor, correlationId);
  }
}
