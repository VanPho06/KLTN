// [STEP-10: NEW]
// src/features/appointments-api.ts

import axios from 'axios';
import { authenticatedGateway } from '../lib/auth.api';
// [STEP-10-FIX: ADDED]
const APPOINTMENTS_BASE = '/access/scheduling/appointments';
const PATIENTS_BASE = '/access/scheduling/patients';
export type AppointmentStatus =
  | 'REQUESTED'
  | 'CONFIRMED'
  | 'CHECKED_IN'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_SHOW'
  | 'RESCHEDULED';

export interface Appointment {
  searchMatch?: { fullName: string; phoneHint: string | null };
  id: string;
  facilityId: string;
  appointmentCode: string;
  patientId: string;
  slotId: string;
  practitionerId: string;
  specialtyId: string;
  serviceId: string;
  startAt: string;
  endAt: string;
  mode: 'IN_PERSON' | 'ONLINE';
  timeZone: string;
  status: AppointmentStatus;
  source: 'RECEPTIONIST' | 'PATIENT' | 'PATIENT_PORTAL' | 'AI_JOURNEY';
  reason: string | null;
  patientSnapshot: {
    patientCode: string;
    fullName: string;
    version: number;
  };
  serviceSnapshot: {
    serviceCode: string;
    name: string;
    durationMinutes: number;
    version: number;
  };
  checkedInAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  noShowAt?: string | null;
  noShowReason?: string | null;
  noShowEligibleAt?: string;
  version: number;
  rescheduledFromId: string | null;
  rescheduledToId: string | null;
  rescheduledAt: string | null;
  rescheduleReason: string | null;
  rescheduledBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PatientEligibility {
  patientId: string;
  patientCode: string;
  fullName: string;
  patientVersion: number;
}

export interface AppointmentSlot {
  id: string;
  facilityId: string;
  scheduleId: string;
  practitionerId: string;
  specialtyId: string;
  roomId: string | null;
  mode: 'IN_PERSON' | 'ONLINE';
  startAt: string;
  endAt: string;
  capacity: number;
  reservedCount: number;
  remainingCapacity: number;
  status: 'OPEN' | 'FULL' | 'BLOCKED' | 'CLOSED';
  version: number;
}

export interface BookingService {
  id: string;
  serviceCode: string;
  name: string;
  serviceType: string;
  departmentId: string | null;
  specialtyId: string | null;
  durationMinutes: number;
  requiresRoom: boolean;
  status: 'ACTIVE' | 'INACTIVE';
}

interface PageResponse<T> {
  data: T[];
  pagination: {
    page: number;
    limit: number;
    hasMore: boolean;
  };
  timeZone?: string;
}

interface DataResponse<T> {
  data: T;
}

export interface AppointmentFilters {
  fromDate: string;
  toDate: string;
  page?: number;
  limit?: number;
  status?: AppointmentStatus;
  appointmentCode?: string;
  appointmentCodeContains?: string;
  search?: string;
  patientId?: string;
  practitionerId?: string;
}

export interface CreateAppointmentInput {
  patientId: string;
  slotId: string;
  serviceId: string;
  reason: string | null;
}

export interface BookingSummary {
  appointmentId: string;
  appointmentCode: string;
  patientId: string;
  slotId: string;
  startAt: string;
  endAt: string;
  createdAt: string;
  statusAtBooking: 'CONFIRMED';
}

export interface RescheduleSummary {
  originalAppointmentId: string;
  originalAppointmentCode: string;
  newAppointmentId: string;
  newAppointmentCode: string;
  patientId: string;
  serviceId: string;
  fromSlotId: string;
  toSlotId: string;
  startAt: string;
  endAt: string;
  rescheduledAt: string;
}


// ============================================================
// [STEP-10: ADDED] Lịch hẹn
// ============================================================

export async function listAppointments(
  filters: AppointmentFilters
): Promise<PageResponse<Appointment>> {
  const response = await authenticatedGateway.get<
    PageResponse<Appointment>
  >(APPOINTMENTS_BASE, {
    params: filters,
  });

  return response.data;
}

export async function getAppointment(
  appointmentId: string
): Promise<Appointment> {
  const response = await authenticatedGateway.get<
    DataResponse<Appointment>
  >(`${APPOINTMENTS_BASE}/${encodeURIComponent(appointmentId)}`);

  return response.data.data;
}


// ============================================================
// [STEP-10: ADDED] Kiểm tra bệnh nhân
// ============================================================

export interface BookingPatientSearchItem {
  patientId: string;
  patientCode: string;
  fullName: string;
  dateOfBirth: string | null;
  phoneHint: string | null;
}

export async function searchBookingPatients(q: string): Promise<{items: BookingPatientSearchItem[]; hasMore: boolean}> {
  const response = await authenticatedGateway.post<DataResponse<{items: BookingPatientSearchItem[]; hasMore: boolean}>>('/auth/patients/search', { q });
  return response.data.data;
}

export async function checkBookingEligibility(
  patientId: string
): Promise<PatientEligibility> {
  const response = await authenticatedGateway.get<
    DataResponse<PatientEligibility>
  >(
    `${PATIENTS_BASE}/${encodeURIComponent(patientId)}/booking-eligibility`
  );

  return response.data.data;
}


// ============================================================
// [STEP-10: ADDED] Đặt lịch
// ============================================================

export async function createAppointment(
  input: CreateAppointmentInput,
  idempotencyKey: string
): Promise<BookingSummary> {
  const response = await authenticatedGateway.post<{
    data: BookingSummary;
    replayed: boolean;
  }>('/access/scheduling/appointments', input, {
    headers: {
      'Idempotency-Key': idempotencyKey,
    },
  });

  return response.data.data;
}


// ============================================================
// [STEP-10: ADDED] Hủy lịch
// ============================================================

export async function cancelAppointment(
  appointmentId: string,
  expectedVersion: number,
  reason: string
): Promise<Appointment> {
  const response = await authenticatedGateway.post<
    DataResponse<Appointment>
  >(
    `${APPOINTMENTS_BASE}/${encodeURIComponent(appointmentId)}/cancel`,
    {
      expectedVersion,
      reason,
    }
  );

  return response.data.data;
}


// ============================================================
// [STEP-10: ADDED] Đổi lịch
// ============================================================

export async function markAppointmentNoShow(appointmentId: string, expectedVersion: number, reason: string): Promise<Appointment> {
  const response = await authenticatedGateway.post<DataResponse<Appointment>>(
    `${APPOINTMENTS_BASE}/${encodeURIComponent(appointmentId)}/no-show`, {expectedVersion, reason});
  return response.data.data;
}

export async function rescheduleAppointment(
  appointmentId: string,
  input: {
    expectedVersion: number;
    newSlotId: string;
    reason: string;
  },
  idempotencyKey: string
): Promise<RescheduleSummary> {
  const response = await authenticatedGateway.post<
    DataResponse<RescheduleSummary>
  >(
    `${APPOINTMENTS_BASE}/${encodeURIComponent(appointmentId)}/reschedule`,
    input,
    {
      headers: {
        'Idempotency-Key': idempotencyKey,
      },
    }
  );

  return response.data.data;
}


// ============================================================
// [STEP-10: ADDED] Lấy slot đang mở theo ngày
// Phân trang để không bỏ sót slot khi có hơn 50 bản ghi.
// ============================================================

export async function listBookableSlots(
  date: string,
  practitionerId?: string
): Promise<AppointmentSlot[]> {
  const items: AppointmentSlot[] = [];

  for (let page = 1; page <= 20; page++) {
    const response = await authenticatedGateway.get<
      PageResponse<AppointmentSlot>
    >('/access/scheduling/slots', {
      params: {
        fromDate: date,
        toDate: date,
        futureOnly: true,
        status: 'OPEN',
        page,
        limit: 50,
        ...(practitionerId
          ? { practitionerId }
          : {}),
      },
    });

    items.push(
      ...response.data.data.filter(
        (slot) =>
          slot.status === 'OPEN' &&
          slot.remainingCapacity > 0
      )
    );

    if (!response.data.pagination.hasMore) {
      return items;
    }
  }

  throw new Error(
    'Danh sách slot vượt quá 1.000 bản ghi. Hãy thu hẹp phạm vi tìm kiếm.'
  );
}


// ============================================================
// [STEP-10: ADDED] Lấy danh mục dịch vụ đang hoạt động
// ============================================================

export async function listActiveBookingServices(): Promise<
  BookingService[]
> {
  const items: BookingService[] = [];

  for (let page = 1; page <= 20; page++) {
    const response = await authenticatedGateway.get<
      PageResponse<BookingService>
    >('/access/catalog/services', {
      params: {
        status: 'ACTIVE',
        page,
        limit: 50,
      },
    });

    items.push(...response.data.data);

    if (!response.data.pagination.hasMore) {
      return items;
    }
  }

  throw new Error(
    'Danh mục dịch vụ vượt quá 1.000 bản ghi.'
  );
}


// ============================================================
// [STEP-10: ADDED] Helpers
// ============================================================

export function appointmentError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const message = error.response?.data?.error?.message;

    if (typeof message === 'string') {
      return message;
    }

    if (error.response?.status === 403) {
      return 'Tài khoản không có quyền thực hiện thao tác này.';
    }

    if (!error.response) {
      return 'Không thể kết nối API Gateway.';
    }

    return `Yêu cầu thất bại (HTTP ${error.response.status}).`;
  }

  return error instanceof Error
    ? error.message
    : 'Đã xảy ra lỗi không xác định.';
}

export function todayLocal(): string {
  const now = new Date();

  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

export function addLocalDays(
  date: string,
  days: number
): string {
  const [year, month, day] = date.split('-').map(Number);

  const value = new Date(year, month - 1, day, 12);
  value.setDate(value.getDate() + days);

  const y = value.getFullYear();
  const m = String(value.getMonth() + 1).padStart(2, '0');
  const d = String(value.getDate()).padStart(2, '0');

  return `${y}-${m}-${d}`;
}

export function validAppointmentRange(
  fromDate: string,
  toDate: string
): boolean {
  if (!fromDate || !toDate) return false;

  const days =
    (Date.parse(`${toDate}T00:00:00Z`) -
      Date.parse(`${fromDate}T00:00:00Z`)) /
      86400000 +
    1;

  return days >= 1 && days <= 31;
}

export function appointmentTime(
  iso: string,
  timeZone = 'Asia/Ho_Chi_Minh'
): string {
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export const appointmentStatusLabels: Record<
  AppointmentStatus,
  string
> = {
  REQUESTED: 'Chờ xử lý',
  CONFIRMED: 'Đã xác nhận',
  CHECKED_IN: 'Đã tiếp nhận',
  COMPLETED: 'Hoàn thành',
  CANCELLED: 'Đã hủy',
  NO_SHOW: 'Không đến',
  RESCHEDULED: 'Đã đổi lịch',
};

export function serviceMatchesSlot(
  service: BookingService,
  slot: AppointmentSlot
): boolean {
  if (
    service.status !== 'ACTIVE' ||
    service.specialtyId !== slot.specialtyId
  ) {
    return false;
  }

  const slotMinutes =
    (new Date(slot.endAt).getTime() -
      new Date(slot.startAt).getTime()) /
    60000;

  if (service.durationMinutes > slotMinutes) {
    return false;
  }

  if (slot.mode === 'IN_PERSON') {
    return (
      service.serviceType === 'EXAM' &&
      slot.roomId !== null
    );
  }

  return (
    service.serviceType === 'TELECONSULT' &&
    service.requiresRoom === false &&
    slot.roomId === null
  );
}