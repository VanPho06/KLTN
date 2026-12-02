import type { CatalogActor } from '../ports/catalog-authorization.port.js';
import { CatalogError } from '../errors/catalog.error.js';
const JOBS = ['DOCTOR','NURSE','RECEPTIONIST','TECHNICIAN','CASHIER','PHARMACIST','MANAGER','ADMIN','OTHER'];
/** The trusted S1 decision is required. No caller-provided role or doctor ID. */
export function ownDoctorId(actor: CatalogActor): string | undefined {
  if (!actor.jobType || !JOBS.includes(actor.jobType)) throw new CatalogError('IAM_UNAVAILABLE','IAM chưa cung cấp loại nhân viên hợp lệ; cần cập nhật S1 và S2');
  return actor.jobType === 'DOCTOR' ? actor.staffId : undefined;
}
export function assertAssignedDoctor(actor: CatalogActor, doctorId: string): void {
  const own = ownDoctorId(actor);
  if (own && own !== doctorId) throw new CatalogError('FORBIDDEN','Bệnh nhân không thuộc bác sĩ được phân công');
}
export function scopeDoctorFilter(actor: CatalogActor, requested?: string): string | undefined {
  const own = ownDoctorId(actor);
  if (own && requested && requested !== own) throw new CatalogError('FORBIDDEN','Không được xem bệnh nhân của bác sĩ khác');
  return own ?? requested;
}
/** A room is a single FIFO queue, even when doctors share it. */
export function roomCanCall(busy: boolean, firstWaiting: number, ownFirstWaiting: number, sentinel=2147483647): boolean {
  return !busy && firstWaiting < sentinel && firstWaiting === ownFirstWaiting;
}

export function scopeAppointmentQuery<T extends {practitionerId?: string}>(actor:CatalogActor,query:T):T {
  const doctorId=scopeDoctorFilter(actor,query.practitionerId);
  return doctorId?{...query,practitionerId:doctorId}:query;
}
