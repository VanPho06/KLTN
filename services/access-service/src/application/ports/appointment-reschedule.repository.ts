import type { CatalogActor } from './catalog-authorization.port.js';
import type { BookingPatient } from './appointment.repository.js';
import type { PractitionerView } from './doctor-schedule.repository.js';
import type { BookingActor } from './booking-actor.js';
export interface RescheduleAppointmentCommand {
  appointmentId: string;
  expectedVersion: number;
  newSlotId: string;
  reason: string;
  idempotencyKey: string;
}
// Kết quả của thao tác lúc commit. GET detail mới phản ánh trạng thái sống về sau.
export interface RescheduleSummary {
  rescheduleId: string;
  originalAppointmentId: string;
  originalAppointmentCode: string;
  originalStatusAtReschedule: 'RESCHEDULED';
  originalVersionAfter: number;
  newAppointmentId: string;
  newAppointmentCode: string;
  newStatusAtReschedule: 'CONFIRMED';
  patientId: string;
  serviceId: string;
  fromSlotId: string;
  toSlotId: string;
  startAt: string;
  endAt: string;
  rescheduledAt: string;
}
export interface RescheduleResult { summary: RescheduleSummary; replayed: boolean; }
export interface AppointmentRescheduleRepository {
  replayReschedule(actor: BookingActor, command: RescheduleAppointmentCommand): Promise<RescheduleResult | null>;
  reschedule(actor: BookingActor, command: RescheduleAppointmentCommand, patient: BookingPatient, doctor: PractitionerView, correlationId: string): Promise<RescheduleResult>;
}
