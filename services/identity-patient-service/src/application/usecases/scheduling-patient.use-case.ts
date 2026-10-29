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
  async execute(token: string, input: unknown) {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !['patientId', 'permission'].includes(k)) ||
      !('patientId' in input) || typeof input.patientId !== 'string' || !/^[a-f0-9]{24}$/i.test(input.patientId) ||
      !('permission' in input) || (input.permission !== 'apt.appointment.create' && input.permission !== 'apt.appointment.reschedule' && input.permission !== 'apt.appointment.check-in')) {
      throw new SchedulingPatientError('INVALID_PATIENT_REQUEST', 'Yêu cầu xác minh hồ sơ không hợp lệ');
    }
    const actor = await this.authorize.execute(token, input.permission);
    const patient = await this.repository.findEligible(actor.facilityId, input.patientId.toLowerCase());
    if (!patient) throw new SchedulingPatientError('PATIENT_NOT_ELIGIBLE', 'Hồ sơ không tồn tại, khác cơ sở, INACTIVE hoặc MERGED');
    return { contractVersion: 1, actor, result: patient };
  }
}
