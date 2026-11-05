
export interface JourneyCatalogStep {
  stepId: string;
  specialtyId: string;
  serviceCode: string;
  serviceType: 'EXAM';
  durationMinutes: number;
  resultLagMinutes: 0;
  dependsOn: string[];
}

export interface JourneyCatalogSnapshot {
  facility: {
    status: string;
    timeZone: string;
  } | null;

  inbox: {
    eventId: string;
    eventType: string;
    status: string;
    payloadHash: string;
  } | null;

  evidence: {
    facilityId: string;
    visitId: string;
    patientId: string;
    journeyRequestId: string;
    planId: string;
    eventId: string;
    payloadHash: string;
    clinicalVersion: number;
    confirmedAt: string;
    receivedAt: string;
    status: string;
    steps: JourneyCatalogStep[];
  } | null;

  request: {
    id: string;
    patientId: string;
    serviceDate: string;
    primarySpecialtyId: string;
    requestedSpecialtyIds: string[];
    status: string;
    version: number;
  } | null;

  visit: {
    id: string;
    patientId: string;
    serviceDate: string;
    specialtyId: string;
    mode: string;
    status: string;
    version: number;
  } | null;

  services: {
    serviceCode: string;
    specialtyId: string;
    departmentId: string;
    serviceType: string;
    durationMinutes: number;
    requiresRoom: boolean;
    status: string;
    version: number;
  }[];

  specialties: {
    id: string;
    departmentId: string;
    status: string;
    version: number;
  }[];

  departments: {
    id: string;
    status: string;
    version: number;
  }[];
}
