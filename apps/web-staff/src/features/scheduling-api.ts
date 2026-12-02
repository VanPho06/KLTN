// [S2.9: NEW FILE]
import axios from 'axios';
import { authenticatedGateway } from '../lib/auth.api';
import { listRooms, type Room } from './rooms-api';
import {
  listSpecialties,
  type Specialty,
} from './specialties-api';

const BASE = '/access/scheduling';

export type ScheduleStatus =
  | 'DRAFT'
  | 'PUBLISHED'
  | 'SUSPENDED'
  | 'EXPIRED';

export type ScheduleMode = 'IN_PERSON' | 'ONLINE';

export type SlotStatus =
  | 'OPEN'
  | 'FULL'
  | 'BLOCKED'
  | 'CLOSED';

export interface WeeklyWindow {
  dayOfWeek: number; // 1 = Thứ Hai, 7 = Chủ nhật
  startMinute: number;
  endMinute: number;
  mode: ScheduleMode;
}

export interface ScheduleException {
  date: string;
  startMinute: number;
  endMinute: number;
  type: 'BLOCK';
  reason: string;
}

export interface ScheduleConfiguration {
  roomId: string | null;
  validFromDate: string;
  validToDate: string;
  weeklyWindows: WeeklyWindow[];
  exceptions: ScheduleException[];
  slotDurationMinutes: number;
  capacityPerSlot: number;
}

export interface DoctorSchedule extends ScheduleConfiguration {
  id: string;
  facilityId: string;
  practitionerId: string;
  specialtyId: string;
  timeZone: string;
  validFrom: string;
  validTo: string;
  status: ScheduleStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface Practitioner {
  practitionerId: string;
  staffCode: string;
  fullName: string;
  departmentId: string | null;
  specialtyIds: string[];
  staffVersion: number;
}

export interface PageResponse<T> {
  data: T[];
  pagination: {
    page: number;
    limit: number;
    hasMore: boolean;
  };
}

export interface CreateScheduleInput
  extends ScheduleConfiguration {
  practitionerId: string;
  specialtyId: string;
}

export interface UpdateScheduleInput
  extends ScheduleConfiguration {
  expectedVersion: number;
}

export interface ScheduleActionInput {
  expectedVersion: number;
  reason: string;
}

export interface MutationResponse<T> {
  data: T;
  changed: boolean;
}

export interface WorkingInterval {
  date: string;
  startMinute: number;
  endMinute: number;
  mode: ScheduleMode;
  roomId: string | null;
  startAt: string;
  endAt: string;
}

export interface SchedulePreview {
  scheduleId: string;
  version: number;
  status: ScheduleStatus;
  timeZone: string;
  fromDate: string;
  toDate: string;
  bookable: false;
  intervals: WorkingInterval[];
}

export interface Slot {
  id: string;
  facilityId: string;
  scheduleId: string;
  scheduleVersion: number;
  practitionerId: string;
  specialtyId: string;
  roomId: string | null;
  mode: ScheduleMode;
  startAt: string;
  endAt: string;
  capacity: number;
  reservedCount: number;
  remainingCapacity: number;
  status: SlotStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface PlannedSlot {
  date: string;
  startAt: string;
  endAt: string;
  mode: ScheduleMode;
  roomId: string | null;
  capacity: number;
}

export type PreviewSlot = PlannedSlot & (
  | { state: 'NEW' }
  | { state: 'EXISTING'; existingSlotId: string; existingStatus: SlotStatus; remainingCapacity: number }
  | { state: 'CONFLICT'; conflictCode: 'SLOT_CONFLICT' | 'SLOT_DATA_INCONSISTENT' }
);

export interface SlotPreview {
  scheduleId: string;
  scheduleVersion: number;
  timeZone: string;
  fromDate: string;
  toDate: string;
  previewOnly: true;
  cutoffAt: string;
  slots: PreviewSlot[];
  skippedPastCount: number;
  totalCandidateCount: number;
  newCount: number;
  existingCount: number;
  conflictCount: number;
  newCapacity: number;
}

export interface GenerationSummary {
  generationId: string;
  scheduleId: string;
  scheduleVersion: number;
  timeZone: string;
  fromDate: string;
  toDate: string;
  generatedAt: string;
  createdCount: number;
  existingCount: number;
  skippedPastCount: number;
  totalCandidateCount: number;
}

export interface GenerationResponse {
  data: GenerationSummary;
  replayed: boolean;
}

export interface SlotPage extends PageResponse<Slot> {
  timeZone: string;
}

export interface SlotQuery {
  departmentId?: string;
  fromDate: string;
  toDate: string;
  page?: number;
  limit?: number;
  futureOnly?: boolean;
  scheduleId?: string;
  practitionerId?: string;
  specialtyId?: string;
  status?: SlotStatus;
  mode?: ScheduleMode;
}

// [S2.9: SCHEDULE READ]

export async function listPractitioners(params: {
  page?: number;
  limit?: number;
  q?: string;
  specialtyId?: string;
} = {}): Promise<PageResponse<Practitioner>> {
  const response =
    await authenticatedGateway.get<PageResponse<Practitioner>>(
      `${BASE}/practitioners`,
      { params },
    );

  return response.data;
}

export async function listSchedules(params: {
  departmentId?: string;
  page?: number;
  limit?: number;
  practitionerId?: string;
  specialtyId?: string;
  status?: ScheduleStatus;
} = {}): Promise<PageResponse<DoctorSchedule>> {
  const response =
    await authenticatedGateway.get<PageResponse<DoctorSchedule>>(
      `${BASE}/schedules`,
      { params },
    );

  return response.data;
}

export async function getSchedule(
  id: string,
): Promise<DoctorSchedule> {
  const response =
    await authenticatedGateway.get<{ data: DoctorSchedule }>(
      `${BASE}/schedules/${encodeURIComponent(id)}`,
    );

  return response.data.data;
}

export async function previewSchedule(
  id: string,
  fromDate: string,
  toDate: string,
): Promise<SchedulePreview> {
  const response =
    await authenticatedGateway.get<{ data: SchedulePreview }>(
      `${BASE}/schedules/${encodeURIComponent(id)}/preview`,
      { params: { fromDate, toDate } },
    );

  return response.data.data;
}

export type ScheduleReviewInput =
  | {kind:'CREATE'; input: CreateScheduleInput}
  | {kind:'UPDATE'; scheduleId:string; input:UpdateScheduleInput};
export interface ScheduleReviewResult {
  previewOnly: true; checkedAt: string; timeZone: string; canPublish: boolean;
  issue: {code:'SCHEDULE_CONFLICT'|'INVALID_SCHEDULE_STATE';message:string}|null;
  workingDays: number; totalMinutes: number; totalSlots: number; totalCapacity: number;
  weeklyMinutes: number; weeklySlots: number;
}
export async function reviewSchedule(input: ScheduleReviewInput): Promise<ScheduleReviewResult> {
  const response = await authenticatedGateway.post<{data:ScheduleReviewResult}>(`${BASE}/schedules/review`,input);
  return response.data.data;
}

// [S2.9: SCHEDULE WRITE]

export async function createSchedule(
  input: CreateScheduleInput,
): Promise<MutationResponse<DoctorSchedule>> {
  const response =
    await authenticatedGateway.post<
      MutationResponse<DoctorSchedule>
    >(`${BASE}/schedules`, input);

  return response.data;
}

export async function updateSchedule(
  id: string,
  input: UpdateScheduleInput,
): Promise<MutationResponse<DoctorSchedule>> {
  const response =
    await authenticatedGateway.patch<
      MutationResponse<DoctorSchedule>
    >(
      `${BASE}/schedules/${encodeURIComponent(id)}`,
      input,
    );

  return response.data;
}

export async function changeScheduleStatus(
  id: string,
  action: 'publish' | 'suspend' | 'expire',
  input: ScheduleActionInput,
): Promise<MutationResponse<DoctorSchedule>> {
  const response =
    await authenticatedGateway.post<
      MutationResponse<DoctorSchedule>
    >(
      `${BASE}/schedules/${encodeURIComponent(id)}/${action}`,
      input,
    );

  return response.data;
}

// [S2.9: SLOT READ]

export async function previewSlots(
  scheduleId: string,
  fromDate: string,
  toDate: string,
): Promise<SlotPreview> {
  const response =
    await authenticatedGateway.get<{ data: SlotPreview }>(
      `${BASE}/schedules/${encodeURIComponent(scheduleId)}/slot-preview`,
      { params: { fromDate, toDate } },
    );

  return response.data.data;
}

export async function listSlots(
  params: SlotQuery,
): Promise<SlotPage> {
  const response =
    await authenticatedGateway.get<SlotPage>(
      `${BASE}/slots`,
      { params },
    );

  return response.data;
}

export async function getSlot(
  id: string,
): Promise<{ data: Slot; timeZone: string }> {
  const response =
    await authenticatedGateway.get<{
      data: Slot;
      timeZone: string;
    }>(
      `${BASE}/slots/${encodeURIComponent(id)}`,
    );

  return response.data;
}

// [S2.9: SLOT WRITE]

// Cùng một lần gửi lại phải dùng cùng Idempotency-Key.
export async function generateSlots(
  scheduleId: string,
  input: {
    expectedScheduleVersion: number;
    fromDate: string;
    toDate: string;
  },
  idempotencyKey: string,
): Promise<GenerationResponse> {
  const response =
    await authenticatedGateway.post<GenerationResponse>(
      `${BASE}/schedules/${encodeURIComponent(scheduleId)}/slots/generate`,
      input,
      {
        headers: {
          'Idempotency-Key': idempotencyKey,
        },
      },
    );

  return response.data;
}

export async function changeSlotStatus(
  id: string,
  action: 'block' | 'unblock' | 'close',
  input: {
    expectedVersion: number;
    reason: string;
  },
): Promise<MutationResponse<Slot>> {
  const response =
    await authenticatedGateway.post<MutationResponse<Slot>>(
      `${BASE}/slots/${encodeURIComponent(id)}/${action}`,
      input,
    );

  return response.data;
}

// [S2.9: REAL LOOKUP DATA]

async function collectAll<T>(
  loader: (page: number) => Promise<PageResponse<T>>,
  maxPages = 1000,
): Promise<T[]> {
  const result: T[] = [];

  for (let page = 1; page <= maxPages; page++) {
    const response = await loader(page);

    result.push(...response.data);

    if (!response.pagination.hasMore) {
      return result;
    }
  }

  throw new Error('Danh sách vượt giới hạn phân trang');
}

export function loadAllPractitioners() {
  return collectAll(
    page => listPractitioners({ page, limit: 20 }),
  );
}

export function loadAllSchedules() {
  return collectAll(
    page => listSchedules({ page, limit: 20 }),
  );
}

export function loadAllActiveConsultationRooms(): Promise<Room[]> {
  return collectAll(
    page => listRooms({ page, limit: 50 }),
  ).then(rooms =>
    rooms.filter(
      room =>
        room.status === 'ACTIVE' &&
        room.roomType === 'CONSULTATION',
    ),
  );
}

export function loadAllSchedulingSpecialties(): Promise<Specialty[]> {
  return collectAll(page => listSpecialties({ page, limit: 50 }));
}

export function loadAllActiveSpecialties(): Promise<Specialty[]> {
  return collectAll(
    page => listSpecialties({ page, limit: 50 }),
  ).then(specialties =>
    specialties.filter(item => item.status === 'ACTIVE'),
  );
}

// [S2.9: COMMON ERROR HANDLING]

export function schedulingError(error: unknown): string {
  if (!axios.isAxiosError(error)) {
    return error instanceof Error
      ? error.message
      : 'Không thể xử lý yêu cầu.';
  }

  if (!error.response) {
    return 'Không thể kết nối API Gateway hoặc Access Service.';
  }

  const body: unknown = error.response.data;
  let code: string | undefined;
  let message: string | undefined;

  if (body && typeof body === 'object' && 'error' in body) {
    const detail = body.error;

    if (detail && typeof detail === 'object') {
      if ('code' in detail && typeof detail.code === 'string') {
        code = detail.code;
      }

      if (
        'message' in detail &&
        typeof detail.message === 'string'
      ) {
        message = detail.message;
      }
    }
  }

  switch (code) {
    case 'FORBIDDEN':
      return 'Tài khoản không có quyền thực hiện chức năng này.';

    case 'VERSION_CONFLICT':
      return 'Dữ liệu đã thay đổi. Hãy tải lại phiên bản mới.';

    case 'SCHEDULE_CONFLICT':
      return message ?? 'Lịch trùng bác sĩ hoặc phòng.';

    case 'SCHEDULE_HAS_SLOTS':
      return 'Lịch đã sinh slot. Hiện chưa thể sửa hoặc chuyển trạng thái.';

    case 'INVALID_SCHEDULE_STATE':
    case 'INVALID_SLOT_STATE':
      return message ?? 'Trạng thái không cho phép thao tác.';

    case 'SLOT_IN_USE':
      return 'Slot còn lịch hẹn hoặc chỗ đã được giữ.';

    case 'SLOT_CONFLICT':
    case 'SLOT_DATA_INCONSISTENT':
      return message ?? 'Slot bị xung đột hoặc dữ liệu không nhất quán.';

    case 'IDEMPOTENCY_CONFLICT':
      return 'Idempotency-Key đã dùng cho nội dung khác.';

    case 'NO_FUTURE_SLOTS':
      return 'Không còn slot tương lai trong khoảng ngày đã chọn.';

    case 'INVALID_REFERENCE':
      return message ?? 'Bác sĩ, chuyên khoa hoặc phòng không hợp lệ.';

    case 'INVALID_INPUT':
    case 'INVALID_SCHEDULE':
    case 'INVALID_SLOT_INPUT':
      return message ?? 'Thông tin đầu vào không hợp lệ.';

    case 'SCHEDULE_NOT_FOUND':
    case 'SLOT_NOT_FOUND':
      return 'Không tìm thấy dữ liệu.';
  }

  if (error.response.status >= 500) {
    return 'Máy chủ tạm thời không khả dụng.';
  }

  return message ?? 'Không thể xử lý yêu cầu.';
}

// [S2.9: DATE/TIME UTILITIES]

export function todayLocal(): string {
  const date = new Date();

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');

  return `${year}-${month}-${day}`;
}

export function addCalendarDays(
  date: string,
  days: number,
): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function dateRangeValid(
  fromDate: string,
  toDate: string,
  maxDays: number,
): boolean {
  const from = Date.parse(`${fromDate}T00:00:00Z`);
  const to = Date.parse(`${toDate}T00:00:00Z`);

  return (
    Number.isFinite(from) &&
    Number.isFinite(to) &&
    from <= to &&
    Math.floor((to - from) / 86400000) + 1 <= maxDays
  );
}

export function formatInZone(
  iso: string,
  timeZone: string,
): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(iso));
}

export function timeToMinutes(value: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);

  if (!match) {
    throw new Error('Giờ phải có dạng HH:mm');
  }

  return Number(match[1]) * 60 + Number(match[2]);
}

export function minutesToTime(value: number): string {
  const hours = Math.floor(value / 60);
  const minutes = value % 60;

  return (
    `${String(hours).padStart(2, '0')}:` +
    `${String(minutes).padStart(2, '0')}`
  );
}