// [S2.7 ROOMS - NEW FILE]

import axios from 'axios';
import { authenticatedGateway } from '../lib/auth.api';
import { listDepartments, type Department } from './departments-api';

// 1. Các giá trị hợp lệ theo BE
export const ROOM_TYPES = [
  'CONSULTATION',
  'LAB',
  'IMAGING',
  'PROCEDURE',
  'TELECONSULT',
  'PHARMACY',
  'CASHIER',
] as const;

export type RoomType = (typeof ROOM_TYPES)[number];

export type RoomStatus =
  | 'ACTIVE'
  | 'MAINTENANCE'
  | 'INACTIVE';

// 2. Dữ liệu phòng do BE trả về
export interface Room {
  id: string;
  facilityId: string;
  roomCode: string;
  name: string;
  departmentId: string | null;
  roomType: RoomType;
  status: RoomStatus;
  version: number;
}

// 3. Bộ lọc
export interface RoomQuery {
  page?: number;
  limit?: number;
  q?: string;
  status?: RoomStatus;
  departmentId?: string;
  roomType?: RoomType;
}

export interface RoomPage {
  data: Room[];
  pagination: {
    page: number;
    limit: number;
    hasMore: boolean;
  };
}

// 4. Request tạo phòng
export interface CreateRoomInput {
  roomCode?: string;
  name: string;
  departmentId: string | null;
  roomType: RoomType;
}

// 5. Request cập nhật tên
export interface UpdateRoomInput {
  expectedVersion: number;
  name: string;
}

// 6. Request cập nhật trạng thái
export interface SetRoomStatusInput {
  expectedVersion: number;
  status: RoomStatus;
  reason: string;
}

export interface RoomMutationResponse {
  data: Room;
  changed: boolean;
}

const BASE = '/access/catalog/rooms';

// GET /access/catalog/rooms
export async function listRooms(
  query: RoomQuery = {},
): Promise<RoomPage> {
  const response = await authenticatedGateway.get<RoomPage>(
    BASE,
    { params: query },
  );

  return response.data;
}

// GET /access/catalog/rooms/:id
export async function getRoom(id: string): Promise<Room> {
  const response = await authenticatedGateway.get<{ data: Room }>(
    `${BASE}/${encodeURIComponent(id)}`,
  );

  return response.data.data;
}

// POST /access/catalog/rooms
export async function createRoom(
  input: CreateRoomInput,
): Promise<RoomMutationResponse> {
  const response =
    await authenticatedGateway.post<RoomMutationResponse>(
      BASE,
      input,
    );

  return response.data;
}

// PATCH /access/catalog/rooms/:id
export async function updateRoom(
  id: string,
  input: UpdateRoomInput,
): Promise<RoomMutationResponse> {
  const response =
    await authenticatedGateway.patch<RoomMutationResponse>(
      `${BASE}/${encodeURIComponent(id)}`,
      input,
    );

  return response.data;
}

// PATCH /access/catalog/rooms/:id/status
export async function setRoomStatus(
  id: string,
  input: SetRoomStatusInput,
): Promise<RoomMutationResponse> {
  const response =
    await authenticatedGateway.patch<RoomMutationResponse>(
      `${BASE}/${encodeURIComponent(id)}/status`,
      input,
    );

  return response.data;
}

// Lấy toàn bộ khoa để hiển thị tên và chọn khoa khi tạo phòng.
// Dùng lại API của bước 5, không sử dụng mock.
export async function loadRoomDepartments(): Promise<Department[]> {
  const departments: Department[] = [];

  for (let page = 1; page <= 1000; page++) {
    const result = await listDepartments({
      page,
      limit: 50,
    });

    departments.push(...result.data);

    if (!result.pagination.hasMore) {
      return departments;
    }
  }

  throw new Error('Danh sách khoa vượt giới hạn phân trang');
}

// Thông báo lỗi thân thiện với người sử dụng
export function roomErrorMessage(error: unknown): string {
  if (!axios.isAxiosError(error)) {
    return error instanceof Error
      ? error.message
      : 'Không thể xử lý yêu cầu.';
  }

  if (!error.response) {
    return 'Không thể kết nối API Gateway hoặc Access Service.';
  }

  const data: unknown = error.response.data;

  let code: string | undefined;
  let serverMessage: string | undefined;

  if (typeof data === 'object' && data !== null && 'error' in data) {
    const detail = data.error;

    if (typeof detail === 'object' && detail !== null) {
      if ('code' in detail && typeof detail.code === 'string') {
        code = detail.code;
      }

      if (
        'message' in detail &&
        typeof detail.message === 'string'
      ) {
        serverMessage = detail.message;
      }
    }
  }

  switch (code) {
    case 'FORBIDDEN':
      return 'Tài khoản không có quyền thực hiện chức năng này.';

    case 'VERSION_CONFLICT':
      return 'Phòng đã được người khác cập nhật. Hãy tải lại dữ liệu.';

    case 'CATALOG_CODE_CONFLICT':
      return 'Mã phòng đã tồn tại trong cơ sở này.';

    case 'INVALID_REFERENCE':
      return serverMessage ??
        'Khoa được chọn không tồn tại hoặc không hoạt động.';

    case 'CATALOG_IN_USE':
      return serverMessage ??
        'Phòng đang được sử dụng và chưa thể chuyển trạng thái.';

    case 'CATALOG_NOT_FOUND':
      return 'Không tìm thấy phòng trong cơ sở hiện tại.';

    case 'FACILITY_NOT_AVAILABLE':
      return 'Cơ sở hiện tại không hoạt động.';

    case 'INVALID_INPUT':
    case 'INVALID_QUERY':
      return serverMessage ?? 'Dữ liệu gửi lên không hợp lệ.';

    case 'IAM_UNAVAILABLE':
      return 'Dịch vụ phân quyền tạm thời không khả dụng.';
  }

  if (error.response.status >= 500) {
    return 'Máy chủ tạm thời không khả dụng.';
  }

  return serverMessage ?? 'Không thể thực hiện yêu cầu.';
}