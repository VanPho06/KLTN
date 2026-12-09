import type { BookingActor } from './booking-actor.js';
import type { CatalogActor } from './catalog-authorization.port.js';
import type { PractitionerView } from './doctor-schedule.repository.js';
import type { AppointmentStatus } from '../../domain/scheduling/appointment.js';
export interface BookingPatient {
  patientId: string; patientCode: string; fullName: string; patientVersion: number;
}
export type BookingPatientPermission = 'apt.appointment.create' | 'apt.journey.apply' | 'apt.appointment.reschedule' | 'apt.appointment.check-in';
export interface AppointmentPatientMatch { patientId: string; fullName: string; phoneHint: string | null; }
export interface BookingPatientDirectory {
  searchForAppointments?(token: string, actor: CatalogActor, term: string): Promise<AppointmentPatientMatch[]>;
  check(token: string, actor: CatalogActor, patientId: string, permission?: BookingPatientPermission): Promise<BookingPatient>;
}
export interface CreateAppointmentCommand {
  patientId: string; slotId: string; serviceId: string; reason: string | null; idempotencyKey: string;
}
export interface CancelAppointmentCommand { appointmentId: string; expectedVersion: number; reason: string; outcome?: 'NO_SHOW'; }
export interface AppointmentView {
  searchMatch?: { fullName: string; phoneHint: string | null };
  id: string; facilityId: string; appointmentCode: string;
  patientId: string; slotId: string; practitionerId: string; specialtyId: string; serviceId: string;
  startAt: string; endAt: string; mode: 'IN_PERSON' | 'ONLINE'; timeZone: string;
  status: AppointmentStatus; source: 'RECEPTIONIST' | 'PATIENT' | 'AI_JOURNEY'; reason: string | null;
  patientSnapshot: { patientCode: string; fullName: string; version: number };
  serviceSnapshot: { serviceCode: string; name: string; durationMinutes: number; version: number };
  checkedInAt: string | null; cancelledAt: string | null; cancelReason: string | null; version: number;
  noShowAt?: string | null; noShowReason?: string | null; noShowEligibleAt?: string;
  rescheduledFromId: string | null; rescheduledToId: string | null;
  rescheduledAt: string | null; rescheduleReason: string | null; rescheduledBy: string | null;
  createdAt: string; updatedAt: string;
}
export interface BookingSummary {
  appointmentId: string; appointmentCode: string; patientId: string; slotId: string;
  startAt: string; endAt: string; createdAt: string; statusAtBooking: 'CONFIRMED';
}
export interface BookingResult { booking: BookingSummary; replayed: boolean; }
export interface AppointmentQuery {
  fromAt: Date; toAt: Date; page: number; limit: number;
  patientId?: string; practitionerId?: string; slotId?: string;
  status?: AppointmentStatus; appointmentCode?: string; appointmentCodeContains?: string; search?: string; searchPatientIds?: string[];
}
export interface AppointmentRepository {
  replay(actor: BookingActor, command: CreateAppointmentCommand): Promise<BookingResult | null>;
  create(actor: BookingActor, command: CreateAppointmentCommand, patient: BookingPatient, doctor: PractitionerView, correlationId: string): Promise<BookingResult>;
  cancel(actor: BookingActor, command: CancelAppointmentCommand, correlationId: string): Promise<{ item: AppointmentView; changed: boolean }>;
  findById(facilityId: string, id: string): Promise<AppointmentView | null>;
  list(facilityId: string, query: AppointmentQuery): Promise<{ items: AppointmentView[]; page: number; limit: number; hasMore: boolean }>;
}
