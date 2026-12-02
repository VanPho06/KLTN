/** S2.10 Queue Management — dữ liệu thật từ Access Service qua Gateway. */
import axios from 'axios';
import { authenticatedGateway } from '../lib/auth.api';
import { listRooms, type Room } from './rooms-api';
import type { Visit } from './reception-api';

const BASE = '/access/queue';

export interface QueueRoomOverview { roomId:string; roomName:string; roomCode:string; counts:Record<QueueStatus,number>; currentCode:string|null; canCall:boolean; }
export interface QueueOverview { scope:'OWN'|'FACILITY'; staffId:string; serviceDate:string; rooms:QueueRoomOverview[]; }
export async function getQueueOverview(serviceDate:string):Promise<QueueOverview> {
  const r=await authenticatedGateway.get<{data:QueueOverview}>(`${BASE}/overview`,{params:{serviceDate}});
  if(!r.data.data || !['OWN','FACILITY'].includes(r.data.data.scope) || r.data.data.serviceDate!==serviceDate || !Array.isArray(r.data.data.rooms)) throw new Error('Phản hồi tổng quan hàng đợi không hợp lệ');
  return r.data.data;
}

export type QueueStatus = 'WAITING' | 'CALLED' | 'IN_SERVICE' | 'DONE' | 'ABSENT' | 'CANCELLED';
export type QueueAction = 'ENQUEUE' | 'CALL_NEXT' | 'RECALL' | 'MARK_ABSENT' | 'START_SERVICE' | 'COMPLETE_SERVICE';

export interface QueueEntry {
  id: string;
  facilityId: string;
  visitId: string;
  visitCode: string;
  patientId: string;
  roomId: string;
  doctorId: string;
  queueId: string;
  serviceDate: string;
  timeZone: string;
  roomCodeSnapshot: string;
  roomNameSnapshot: string;
  ticketNumber: number;
  displayCode: string;
  priorityClass: 'NORMAL';
  status: QueueStatus;
  active: boolean;
  serving: boolean;
  checkedInAt: string;
  calledAt: string | null;
  inServiceAt: string | null;
  completedAt: string | null;
  absentAt: string | null;
  callCount: number;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface QueueEvent {
  id: string;
  queueEntryId: string;
  eventType: string;
  actorId: string | null;
  occurredAt: string;
  reason: string | null;
  metadata: Record<string, unknown>;
}

interface PageResponse<T> {
  data: T[];
  pagination: { page: number; limit: number; hasMore: boolean };
}

export interface QueueMutation {
  operationId: string;
  action: QueueAction;
  entry: QueueEntry;
  visitStatusAfter: string;
  visitVersionAfter: number;
}

export interface QueueMutationResponse {
  data: QueueMutation;
  replayed: boolean;
}

/** Chỉ liệt kê phòng CONSULTATION + ACTIVE; không hardcode room ID trong .env. */
export async function listActiveQueueRooms(): Promise<Room[]> {
  const all: Room[] = [];
  for (let page = 1; page <= 20; page++) {
    const result = await listRooms({ status: 'ACTIVE', roomType: 'CONSULTATION', page, limit: 50 });
    all.push(...result.data);
    if (!result.pagination.hasMore) {
      return all.sort((a, b) => a.roomCode.localeCompare(b.roomCode, 'vi', { numeric: true }));
    }
  }
  throw new Error('Số phòng khám vượt giới hạn 1.000; cần bổ sung phân trang phòng.');
}

/** BE chỉ hỗ trợ phân trang cho từng phòng; tổng hợp các trang để tìm kiếm và tính số liệu chính xác. */
export async function listRoomQueue(roomId: string, serviceDate: string): Promise<QueueEntry[]> {
  const all: QueueEntry[] = [];
  for (let page = 1; page <= 40; page++) {
    const response = await authenticatedGateway.get<PageResponse<QueueEntry>>(
      `${BASE}/rooms/${encodeURIComponent(roomId)}/entries`,
      { params: { serviceDate, page, limit: 50 } },
    );
    all.push(...response.data.data);
    if (!response.data.pagination.hasMore) return all;
  }
  throw new Error('Hàng đợi có trên 2.000 phiếu trong một phòng/ngày. Không hiển thị thống kê chưa đầy đủ.');
}

export async function getQueueEntry(entryId: string): Promise<QueueEntry> {
  const response = await authenticatedGateway.get<{ data: QueueEntry }>(
    `${BASE}/entries/${encodeURIComponent(entryId)}`,
  );
  return response.data.data;
}

export async function listQueueEvents(entryId: string): Promise<QueueEvent[]> {
  const all: QueueEvent[] = [];
  for (let page = 1; page <= 10; page++) {
    const response = await authenticatedGateway.get<PageResponse<QueueEvent>>(
      `${BASE}/entries/${encodeURIComponent(entryId)}/events`,
      { params: { page, limit: 50 } },
    );
    all.push(...response.data.data);
    if (!response.data.pagination.hasMore) return all;
  }
  throw new Error('Lịch sử phiếu có quá 500 sự kiện; vui lòng mở theo phân trang.');
}

type QueueCommand =
  | { action: 'CALL_NEXT'; roomId: string; serviceDate: string }
  | { action: 'ENQUEUE'; visitId: string; expectedVersion: number; reason: string }
  | { action: 'RECALL' | 'START_SERVICE'; entryId: string; expectedVersion: number }
  | { action: 'MARK_ABSENT'; entryId: string; expectedVersion: number; reason: string }
  | { action: 'COMPLETE_SERVICE'; entryId: string; expectedVersion: number; expectedVisitVersion: number };

/** Tất cả POST phải có Idempotency-Key UUIDv4; với retry phải dùng lại key và body. */
export async function mutateQueue(command: QueueCommand, idempotencyKey: string): Promise<QueueMutationResponse> {
  const headers = { 'Idempotency-Key': idempotencyKey };
  switch (command.action) {
    case 'CALL_NEXT': {
      const response = await authenticatedGateway.post<QueueMutationResponse>(
        `${BASE}/rooms/${encodeURIComponent(command.roomId)}/call-next`,
        { serviceDate: command.serviceDate }, { headers },
      );
      return response.data;
    }
    case 'ENQUEUE': {
      const response = await authenticatedGateway.post<QueueMutationResponse>(
        `${BASE}/visits/${encodeURIComponent(command.visitId)}/enqueue`,
        { expectedVersion: command.expectedVersion, reason: command.reason }, { headers },
      );
      return response.data;
    }
    case 'MARK_ABSENT': {
      const response = await authenticatedGateway.post<QueueMutationResponse>(
        `${BASE}/entries/${encodeURIComponent(command.entryId)}/mark-absent`,
        { expectedVersion: command.expectedVersion, reason: command.reason }, { headers },
      );
      return response.data;
    }
    case 'COMPLETE_SERVICE': {
      const response = await authenticatedGateway.post<QueueMutationResponse>(
        `${BASE}/entries/${encodeURIComponent(command.entryId)}/complete-service`,
        { expectedVersion: command.expectedVersion, expectedVisitVersion: command.expectedVisitVersion }, { headers },
      );
      return response.data;
    }
    case 'RECALL':
    case 'START_SERVICE': {
      const operation = command.action === 'RECALL' ? 'recall' : 'start-service';
      const response = await authenticatedGateway.post<QueueMutationResponse>(
        `${BASE}/entries/${encodeURIComponent(command.entryId)}/${operation}`,
        { expectedVersion: command.expectedVersion }, { headers },
      );
      return response.data;
    }
  }
}

/** COMPLETE_SERVICE cần version thật, cập nhật nhất của Visit từ S2. */
export async function getQueueVisit(visitId: string): Promise<Visit> {
  const response = await authenticatedGateway.get<{ data: Visit }>(
    `/access/reception/visits/${encodeURIComponent(visitId)}`,
  );
  return response.data.data;
}

export function queueError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    if (!error.response) return 'Không kết nối được API Gateway/S2. Vui lòng kiểm tra mạng và các service.';
    const body: unknown = error.response.data;
    if (body && typeof body === 'object' && 'error' in body) {
      const detail = (body as { error?: { message?: unknown; code?: unknown } }).error;
      if (typeof detail?.message === 'string') return detail.message;
    }
    if (error.response.status === 403) return 'Tài khoản chưa có quyền thực hiện thao tác hàng đợi này.';
    if (error.response.status === 409) return 'Dữ liệu vừa thay đổi, vui lòng làm mới hàng chờ.';
    return `Yêu cầu hàng đợi thất bại (HTTP ${error.response.status}).`;
  }
  return error instanceof Error ? error.message : 'Không thể xử lý hàng đợi.';
}
