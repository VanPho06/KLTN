/** D3.4a – S2-only, immutable read projection. This contract has NO Mongo imports. */
export interface JourneyFacilityDayRequestRow {
  id: string; visitId: string; serviceDate: string; status: string;
  primarySpecialtyId: string; requestedSpecialtyIds: string[]; version: number;
}
export interface JourneyFacilityDayVisitRow {
  id: string; serviceDate: string; status: string; mode: string;
  specialtyId: string; doctorId: string; roomId: string | null; version: number;
}
export interface JourneyFacilityDayQueueRow {
  id: string; visitId: string; status: string; active: boolean;
  doctorId: string; roomId: string; version: number;
  inServiceAt: string | null;
}
export interface JourneyFacilityDayAppointmentRow {
  id: string; slotId: string; status: string; doctorId: string;
  startAt: string; endAt: string; version: number;
}
export interface JourneyFacilityDaySlotRow {
  id: string; doctorId: string; roomId: string | null; mode: string;
  startAt: string; endAt: string; version: number;
}
export interface JourneyFacilityDayState {
  facilityId: string; serviceDate: string; facilityStatus: string; timeZone: string;
  requests: JourneyFacilityDayRequestRow[];
  visits: JourneyFacilityDayVisitRow[];
  queues: JourneyFacilityDayQueueRow[];
  appointments: JourneyFacilityDayAppointmentRow[];
  slots: JourneyFacilityDaySlotRow[];
}
export interface JourneyFacilityDayRepository {
  /** Must read within one S2 snapshot transaction; MUST fail on any truncated result. */
  readFacilityDay(facilityId: string, serviceDate: string): Promise<JourneyFacilityDayState>;
}
