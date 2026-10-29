import { ROOM_TYPES, ROOM_STATUSES } from '../../domain/catalog/catalog.constants.js';
import type { RoomType, RoomStatus } from '../../domain/catalog/catalog.constants.js';
import type { CatalogKind, CatalogQuery } from '../ports/catalog-read.repository.js';
import { CatalogError } from '../errors/catalog.error.js';
function invalid(message: string): never { throw new CatalogError('INVALID_QUERY', message); }
export function parseCatalogId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{24}$/i.test(value)) invalid('ID phải gồm 24 ký tự hex');
  return value.toLowerCase();
}
export function parseCatalogQuery(kind: CatalogKind, input: unknown): CatalogQuery {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('Query không hợp lệ');
  const raw = input as Record<string, unknown>;
  const allowed = ['page', 'limit', 'q', 'status', ...(kind !== 'departments' ? ['departmentId'] : []), ...(kind === 'rooms' ? ['roomType'] : [])];
  for (const [key, value] of Object.entries(raw)) {
    if (!allowed.includes(key) || typeof value !== 'string') invalid(`Query không được hỗ trợ hoặc bị lặp: ${key}`);
  }
  function integer(key: string, fallback: number, max: number) {
    const value = raw[key]; if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) invalid(`${key} phải là số nguyên dương`);
    const parsed = Number(value); if (!Number.isSafeInteger(parsed) || parsed > max) invalid(`${key} tối đa ${max}`);
    return parsed;
  }
  const result: CatalogQuery = { page: integer('page', 1, 1000), limit: integer('limit', 20, 50) };
  if (raw.q !== undefined) {
    const q = (raw.q as string).trim(); if (!q || q.length > 80) invalid('q phải có 1–80 ký tự'); result.q = q;
  }
  if (raw.status !== undefined) {
    if (!(ROOM_STATUSES as readonly unknown[]).includes(raw.status) || (kind !== 'rooms' && raw.status === 'MAINTENANCE')) invalid('Trạng thái không hợp lệ');
    result.status = raw.status as RoomStatus;
  }
  if (raw.departmentId !== undefined) result.departmentId = parseCatalogId(raw.departmentId);
  if (raw.roomType !== undefined) {
    if (!(ROOM_TYPES as readonly unknown[]).includes(raw.roomType)) invalid('Loại phòng không hợp lệ');
    result.roomType = raw.roomType as RoomType;
  }
  return result;
}
