import type {
  BookingPatient,
  AppointmentView,
} from "./appointment.repository.js";
import type { PractitionerView } from "./doctor-schedule.repository.js";
export interface PatientContext extends BookingPatient {
  accountId: string;
  facilityId: string;
}
export interface PatientDirectory {
  context(token: string): Promise<PatientContext>;
  doctors(facilityId: string, ids: string[]): Promise<PractitionerView[]>;
  /** [DYNAMIC_DIRECTORY] Danh sách bác sĩ ACTIVE của cơ sở lấy từ S1 (phân trang nội bộ). */
  listDoctors(facilityId: string): Promise<PractitionerView[]>;
}
export interface PortalPage {
  page: number;
  limit: number;
  q?: string;
  facilityId?: string;
  specialtyId?: string;
  serviceId?: string;
  practitionerId?: string;
  fromDate?: string;
  toDate?: string;
}
export type PublicKind =
  | "facilities"
  | "specialties"
  | "services"
  | "doctors"
  | "slots";
export interface PatientPortalReadRepository {
  publicList(kind: PublicKind, q: PortalPage): Promise<unknown>;
  assertTarget(
    facilityId: string,
    slotId: string,
  ): Promise<{ practitionerId: string; specialtyId: string }>;
  facilityZone(id: string): Promise<string>;
  ownedAppointment(
    context: PatientContext,
    id: string,
  ): Promise<AppointmentView | null>;
  hasVisit(facilityId: string, appointmentId: string): Promise<boolean>;
}
