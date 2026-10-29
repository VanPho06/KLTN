import type { CatalogActor } from "./catalog-authorization.port.js";
export type PatientBookingActor = {
  accountId: string;
  facilityId: string;
  staffId: null;
  patientId: string;
};
export type BookingActor = CatalogActor | PatientBookingActor;
export function isPatientActor(a: BookingActor): a is PatientBookingActor {
  return "patientId" in a && a.staffId === null;
}
