import type { SchedulingPatientRepository } from '../ports/scheduling-patient.repository.js';
import type { AuthorizeS2CatalogUseCase } from './authorize-s2-catalog.use-case.js';
export class SchedulingPatientError extends Error {
  constructor(public readonly code: 'INVALID_PATIENT_REQUEST' | 'PATIENT_NOT_ELIGIBLE', message: string) {
    super(message); this.name = 'SchedulingPatientError';
  }
}
export class SchedulingPatientUseCase {
  constructor(
    private readonly authorize: Pick<AuthorizeS2CatalogUseCase, 'execute'>,
    private readonly repository: SchedulingPatientRepository,
  ) {}
  async searchForAppointments(token: string, input: unknown) {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== 1 || !('q' in input) || typeof input.q !== 'string' || input.q.trim().length < 2 || input.q.length > 100 || /[\u0000-\u001f]/.test(input.q)) {
      throw new SchedulingPatientError('INVALID_PATIENT_REQUEST', 'Từ khóa tìm lịch hẹn cần 2–100 ký tự');
    }
    const actor = await this.authorize.execute(token, 'apt.appointment.read');
    if (!this.repository.searchForAppointments) throw new Error('Appointment patient search unavailable');
    const result = await this.repository.searchForAppointments(actor.facilityId, input.q.trim());
    if (result.length > 1000) throw new SchedulingPatientError('INVALID_PATIENT_REQUEST', 'Quá nhiều hồ sơ phù hợp; hãy nhập từ khóa cụ thể hơn');
    return { contractVersion: 1, actor, result };
  }
  async execute(token: string, input: unknown) {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !['patientId', 'permission'].includes(k)) ||
      !('patientId' in input) || typeof input.patientId !== 'string' || !/^[a-f0-9]{24}$/i.test(input.patientId) ||
      !('permission' in input) || (input.permission !== 'apt.appointment.create' && input.permission !== 'apt.journey.apply' && input.permission !== 'apt.appointment.reschedule' && input.permission !== 'apt.appointment.check-in')) {
      throw new SchedulingPatientError('INVALID_PATIENT_REQUEST', 'Yêu cầu xác minh hồ sơ không hợp lệ');
    }
    const actor = await this.authorize.execute(token, input.permission);
    const patient = await this.repository.findEligible(actor.facilityId, input.patientId.toLowerCase());
    if (!patient) throw new SchedulingPatientError('PATIENT_NOT_ELIGIBLE', 'Hồ sơ không tồn tại, khác cơ sở, INACTIVE hoặc MERGED');
    return { contractVersion: 1, actor, result: patient };
  }
}
