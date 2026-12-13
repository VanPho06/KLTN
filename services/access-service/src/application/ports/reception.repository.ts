import type { CatalogActor } from './catalog-authorization.port.js';
import type { BookingPatient } from './appointment.repository.js';
import type { PractitionerView } from './doctor-schedule.repository.js';
import type { VisitStatus } from '../../domain/reception/visit.js';
export interface CheckInCommand { appointmentId: string; expectedVersion: number; idempotencyKey: string; }
export interface CheckInSummary {
  checkInId: string; appointmentId: string; appointmentCode: string;
  patientProfileChanged?: boolean;
  patientFullNameAtCheckIn?: string;
  appointmentStatusAtCheckIn: 'CHECKED_IN'; appointmentVersionAfter: number;
  visitId: string; visitCode: string; visitStatusAtCheckIn: 'CHECKED_IN' | 'WAITING'; visitVersionAtCheckIn: number;
  // Absent on receipts created before S2.10; never rewrite old receipts.
  queue?: { entryId:string;queueId:string;ticketNumber:number;displayCode:string;statusAtCheckIn:'WAITING' };
  patientId: string; checkedInAt: string; serviceDate: string; timeZone: string;
  assignment: { doctorId: string; specialtyId: string; departmentId: string; roomId: string };
}
export interface CheckInResult { summary: CheckInSummary; replayed: boolean; }
export interface VisitView {
  id: string; facilityId: string; visitCode: string; patientId: string;
  appointmentId: string | null; serviceId: string; mode: 'IN_PERSON' | 'ONLINE';
  reception: { checkedInAt: string; checkedInBy: string; source: 'APPOINTMENT' };
  assignment: { doctorId: string; specialtyId: string; departmentId: string; roomId: string | null };
  patientSnapshot: { patientCode: string; fullName: string; version: number };
  serviceSnapshot: { serviceCode: string; name: string; durationMinutes: number; version: number };
  timeZone: string; serviceDate: string; status: VisitStatus; version: number;
  clinicallyCompletedAt: string | null; closedAt: string | null; cancelledAt: string | null; cancelReason: string | null;
  createdAt: string; updatedAt: string;
}
export interface VisitQuery {
  fromAt: Date; toAt: Date; page: number; limit: number;
  patientId?: string; doctorId?: string; roomId?: string; status?: VisitStatus;
}
export interface ReceptionRepository {
  cancelVisit?(actor:CatalogActor,visitId:string,command:import('../../domain/reception/visit-cancellation.policy.js').CancellationCommand,correlationId:string):Promise<import('../../domain/reception/visit-cancellation.policy.js').CancellationResult>;
  closeVisit?(actor:CatalogActor,visitId:string,command:{operationId:string;expectedVersion:number},correlationId:string):Promise<{visitId:string;status:'CLOSED';version:number;closedAt:string;operationId:string|null;replayed:boolean;cleanupPending:boolean}>;
  displayReferences?(actor:CatalogActor,ids:string[]):Promise<VisitView[]>;
  completionReadiness?(actor:CatalogActor,visitId:string,includeSourceProof?:boolean):Promise<unknown>;
  replay(actor: CatalogActor, command: CheckInCommand): Promise<CheckInResult | null>;
  checkIn(actor: CatalogActor, command: CheckInCommand, patient: BookingPatient, doctor: PractitionerView, correlationId: string): Promise<CheckInResult>;
  findById(facilityId: string, id: string): Promise<VisitView | null>;
  findByAppointment(facilityId: string, appointmentId: string): Promise<VisitView | null>;
  list(facilityId: string, query: VisitQuery): Promise<{ items: VisitView[]; page: number; limit: number; hasMore: boolean }>;
}
