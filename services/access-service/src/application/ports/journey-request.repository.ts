import type { CatalogActor } from './catalog-authorization.port.js';

/** IDs here are service-scoped opaque strings; no persistence SDK in this contract. */
export interface JourneyRequestRecord {
  id: string;
  facilityId: string;
  visitId: string;
  patientId: string;
  serviceDate: string;
  primarySpecialtyId: string;
  requestedSpecialtyIds: string[];
  notes: string;
  status: 'REQUESTED' | 'APPLIED';
  clinicalOrdersApproved: false;
  source: 'RECEPTION';
  requestHash: string;
  version: number;
  createdAt: string;
}

export interface JourneyVisitContext {
  id: string;
  patientId: string;
  serviceDate: string;
  mode: string;
  status: string;
  primarySpecialtyId: string;
  assignedDoctorId: string;
  assignedRoomId: string | null;
}

/** One transaction. Caller must perform sequential operations within callback. */
export interface JourneyRegistrationScope {
  findVisit(visitId: string): Promise<JourneyVisitContext | null>;
  findExisting(visitId: string): Promise<JourneyRequestRecord | null>;
  hasWaitingPrimaryQueue(visit: JourneyVisitContext): Promise<boolean>;
  findActiveSpecialtyIds(ids: string[]): Promise<string[]>;
  insertAndAudit(input: {
    visit: JourneyVisitContext;
    specialtyIds: string[];
    notes: string;
    requestHash: string;
    correlationId: string;
  }): Promise<JourneyRequestRecord>;
}

export interface JourneyRequestRepository {
  find(facilityId: string, visitId: string, doctorId?: string): Promise<JourneyRequestRecord | null>;
  transaction<T>(actor: CatalogActor, work: (scope: JourneyRegistrationScope) => Promise<T>): Promise<T>;
}
