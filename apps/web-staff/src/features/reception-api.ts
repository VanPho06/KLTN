
import { authenticatedGateway } from '../lib/auth.api';
import type { Appointment } from './appointments-api';
import { listSpecialties, type Specialty } from './specialties-api';

interface PageResponse<T> {
  data: T[];
  pagination: {
    page: number;
    limit: number;
    hasMore: boolean;
  };
}

export interface Visit {
  id: string;
  visitCode: string;
  appointmentId: string | null;
  patientId: string;
  status: string;
  cancelledAt?: string|null;
  cancelReason?: string|null;
  version: number;
  serviceDate: string;
  timeZone: string;
  patientSnapshot: {
    fullName: string;
    patientCode: string;
  };
  serviceSnapshot: {
    name: string;
  };
  reception: {
    checkedInAt: string;
  };
  assignment: {
    doctorId: string;
    departmentId?: string;
    specialtyId: string;
    roomId: string | null;
  };
}

export interface CheckInReceipt {
  patientProfileChanged?: boolean;
  patientFullNameAtCheckIn?: string;
  appointmentId: string;
  appointmentCode: string;
  visitId: string;
  visitCode: string;
  checkedInAt: string;
  serviceDate?: string;
  assignment?: { doctorId:string; specialtyId:string; departmentId:string; roomId:string };
  queue?: {
    displayCode: string;
    ticketNumber: number;
    entryId: string;
  };
}

// Danh sách lịch CONFIRMED trong ngày
export async function getReceptionAppointments(
  date: string, search?: string
): Promise<Appointment[]> {
  const items: Appointment[] = [];

  for (let page = 1; page <= 20; page++) {
    const response = await authenticatedGateway.get<
      PageResponse<Appointment>
    >('/access/scheduling/appointments', {
      params: {
        fromDate: date,
        toDate: date,
        ...(search ? { search } : { status: 'CONFIRMED' }),
        page,
        limit: 50,
      },
    });

    items.push(...response.data.data);

    if (!response.data.pagination.hasMore) {
      return items;
    }
  }

  throw new Error('Danh sách lịch hẹn vượt giới hạn phân trang.');
}

// Danh sách Visit đã tiếp nhận
export async function getReceptionVisits(
  date: string
): Promise<Visit[]> {
  const items: Visit[] = [];

  for (let page = 1; page <= 20; page++) {
    const response = await authenticatedGateway.get<
      PageResponse<Visit>
    >('/access/reception/visits', {
      params: {
        fromDate: date,
        toDate: date,
        page,
        limit: 50,
      },
    });

    items.push(...response.data.data);

    if (!response.data.pagination.hasMore) {
      return items;
    }
  }

  throw new Error('Danh sách lượt khám vượt giới hạn phân trang.');
}

// Chuyên khoa ACTIVE tại cơ sở
export async function getReceptionSpecialties():
  Promise<Specialty[]> {
  const items: Specialty[] = [];

  for (let page = 1; page <= 20; page++) {
    const result = await listSpecialties({
      status: 'ACTIVE',
      page,
      limit: 50,
    });

    items.push(...result.data);

    if (!result.pagination.hasMore) {
      return items;
    }
  }

  throw new Error('Danh sách chuyên khoa vượt giới hạn phân trang.');
}

// Check-in: tạo Visit qua Backend S2
export async function checkInAppointment(
  appointmentId: string,
  expectedVersion: number,
  idempotencyKey: string
): Promise<CheckInReceipt> {
  const response = await authenticatedGateway.post<{
    data: CheckInReceipt;
    replayed: boolean;
  }>(
    `/access/reception/appointments/${encodeURIComponent(appointmentId)}/check-in`,
    { expectedVersion },
    {
      headers: {
        'Idempotency-Key': idempotencyKey,
      },
    }
  );

  return response.data.data;
}
