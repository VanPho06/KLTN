import { authenticatedGateway } from '../lib/auth.api';

export interface JourneyRequest {
  id: string;
  visitId: string;
  patientId: string;
  serviceDate: string;
  primarySpecialtyId: string;
  requestedSpecialtyIds: string[];
  notes: string;
  status: 'REQUESTED' | 'APPLIED';
  clinicalOrdersApproved: boolean;
  source: 'RECEPTION';
  createdAt: string;
}

export async function saveJourneyRequest(visitId: string, input: {
  requestedSpecialtyIds: string[];
  notes: string;
}): Promise<{ data: JourneyRequest; replayed: boolean }> {
  const response = await authenticatedGateway.post<{ data: JourneyRequest; replayed: boolean }>(
    `/access/journeys/visits/${encodeURIComponent(visitId)}/request`, input
  );
  return response.data;
}

export async function readJourneyRequest(visitId: string): Promise<JourneyRequest> {
  const response = await authenticatedGateway.get<{ data: JourneyRequest }>(
    `/access/journeys/visits/${encodeURIComponent(visitId)}/request`
  );
  return response.data.data;
}
