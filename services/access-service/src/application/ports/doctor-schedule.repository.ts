import type { ScheduleConfiguration, ScheduleStatus } from '../../domain/scheduling/doctor-schedule.js';
import type { CatalogActor } from './catalog-authorization.port.js';
export interface DoctorScheduleView extends ScheduleConfiguration {
  id: string; facilityId: string; practitionerId: string; specialtyId: string;
  timeZone: string; validFrom: string; validTo: string;
  status: ScheduleStatus; version: number; createdAt: string; updatedAt: string;
}
export interface DoctorScheduleQuery { page: number; limit: number; departmentId?: string; practitionerId?: string; specialtyId?: string; status?: ScheduleStatus; }
export interface PractitionerView { practitionerId: string; staffCode: string; fullName: string; departmentId: string|null; specialtyIds: string[]; staffVersion: number; }
export interface PractitionerQuery {page: number; limit: number; q?: string; specialtyId?: string;}
export interface PractitionerDirectory {
  list(token: string, actor: CatalogActor, query: PractitionerQuery): Promise<{items: PractitionerView[]; page: number; limit: number; hasMore: boolean}>;
  check(token: string, actor: CatalogActor, permission: 'apt.schedule.create'|'apt.schedule.update'|'apt.schedule.publish'|'apt.slot.generate'|'apt.slot.unblock'|'apt.appointment.create'|'apt.journey.apply'|'apt.appointment.reschedule'|'apt.appointment.check-in', practitionerId: string, specialtyId: string): Promise<PractitionerView>;
}
export type ScheduleCommand =
  | {operation: 'CREATE'; practitionerId: string; specialtyId: string; fields: ScheduleConfiguration}
  | {operation: 'UPDATE'; id: string; expectedVersion: number; fields: ScheduleConfiguration}
  | {operation: 'PUBLISH'|'SUSPEND'|'EXPIRE'; id: string; expectedVersion: number; reason: string};
export type ScheduleReviewCommand = Extract<ScheduleCommand, {operation: 'CREATE'|'UPDATE'}>;
export interface ScheduleReviewResult {
  previewOnly: true; checkedAt: string; timeZone: string; canPublish: boolean;
  issue: {code: 'SCHEDULE_CONFLICT'|'INVALID_SCHEDULE_STATE'; message: string}|null;
  workingDays: number; totalMinutes: number; totalSlots: number; totalCapacity: number;
  weeklyMinutes: number; weeklySlots: number;
}
export interface DoctorScheduleRepository {
  review(actor: CatalogActor, command: ScheduleReviewCommand, doctor: PractitionerView): Promise<ScheduleReviewResult>;
  list(facilityId: string, query: DoctorScheduleQuery): Promise<{items: DoctorScheduleView[]; page: number; limit: number; hasMore: boolean}>;
  findById(facilityId: string, id: string): Promise<DoctorScheduleView|null>;
  mutate(actor: CatalogActor, command: ScheduleCommand, doctor: PractitionerView|null, correlationId: string): Promise<{item: DoctorScheduleView; changed: boolean}>;
}
