import { CatalogError } from '../errors/catalog.error.js';
import type { CatalogKind } from '../ports/catalog-read.repository.js';
import type { CatalogCreateFields, CatalogPatch, FacilityPatch } from '../ports/catalog-write.repository.js';
import { ROOM_TYPES, ROOM_STATUSES, type RoomType, type RoomStatus } from '../../domain/catalog/catalog.constants.js';
function bad(message: string): never { throw new CatalogError('INVALID_INPUT', message); }
function object(body: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) bad('Body phải là một JSON object');
  const value = body as Record<string, unknown>;
  for (const key of Object.keys(value)) if (!keys.includes(key)) bad(`Trường không được phép: ${key.slice(0, 80)}`);
  return value;
}
function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max || /[\u0000-\u001f]/.test(value)) bad(`${field} phải là chuỗi 1–${max} ký tự, không có ký tự điều khiển`);
  return value.trim();
}
function description(value: unknown) { return value === null || value === undefined ? null : text(value, 'description', 1000); }
export function mutationId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{24}$/i.test(value)) bad('ID phải gồm 24 ký tự hex');
  return value.toLowerCase();
}
function version(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > 2147483646) bad('expectedVersion phải là số nguyên từ 0 đến 2147483646');
  return value;
}
export function parseCreate(kind: CatalogKind, body: unknown): CatalogCreateFields {
  const codeField = { departments: 'departmentCode', specialties: 'specialtyCode', rooms: 'roomCode' }[kind];
  const keys = kind === 'departments' ? [codeField,'name','description'] : kind === 'specialties' ? [codeField,'name','description','departmentId'] : [codeField,'name','departmentId','roomType'];
  const b = object(body, keys), code = b[codeField] === undefined ? '' : text(b[codeField], codeField, 40).toUpperCase();
  if (code && !/^[A-Z0-9][A-Z0-9_-]{0,39}$/.test(code)) bad(`${codeField} chỉ dùng A–Z, 0–9, _ và -`);
  if (new RegExp(`^${{departments:'DEP',specialties:'SPC',rooms:'ROOM'}[kind]}-[0-9]{6}$`).test(code)) bad('Dải mã này do hệ thống cấp');
  const fields: CatalogCreateFields = { code, name: text(b.name,'name',150), description: kind === 'rooms' ? null : description(b.description), departmentId: null };
  if (kind === 'specialties') fields.departmentId = mutationId(b.departmentId);
  if (kind === 'rooms') {
    fields.departmentId = b.departmentId == null ? null : mutationId(b.departmentId);
    if (typeof b.roomType !== 'string' || !(ROOM_TYPES as readonly string[]).includes(b.roomType)) bad('roomType không hợp lệ');
    fields.roomType = b.roomType as RoomType;
  }
  return fields;
}
export function parseUpdate(kind: CatalogKind, body: unknown) {
  const b = object(body, kind === 'rooms' ? ['expectedVersion','name'] : ['expectedVersion','name','description']);
  const fields: CatalogPatch = {};
  if ('name' in b) fields.name = text(b.name,'name',150);
  if ('description' in b) fields.description = description(b.description);
  if (!Object.keys(fields).length) bad('Cần ít nhất một trường cần cập nhật');
  return { expectedVersion: version(b.expectedVersion), fields };
}
export function parseStatus(kind: CatalogKind, body: unknown) {
  const b = object(body,['expectedVersion','status','reason']);
  if (typeof b.status !== 'string' || !(ROOM_STATUSES as readonly string[]).includes(b.status) || (kind !== 'rooms' && b.status === 'MAINTENANCE')) bad('status không hợp lệ');
  return { expectedVersion: version(b.expectedVersion), status: b.status as RoomStatus, reason: text(b.reason,'reason',500) };
}
export function parseFacilityUpdate(body: unknown) {
  const b = object(body,['expectedVersion','name','address','phone']);
  const fields: FacilityPatch = {};
  if ('name' in b) fields.name = text(b.name,'name',200);
  if ('phone' in b) {
    fields.phone = b.phone === null ? null : text(b.phone,'phone',20);
    if (fields.phone !== null && !/^\+?[0-9]{8,15}$/.test(fields.phone)) bad('phone phải gồm 8–15 chữ số, có thể bắt đầu bằng +; dùng null để xóa');
  }
  if ('address' in b) {
    const addr = object(b.address,['line','ward','district','province','countryCode']);
    const countryCode = text(addr.countryCode,'countryCode',2).toUpperCase();
    if (!/^[A-Z]{2}$/.test(countryCode)) bad('countryCode phải có hai chữ cái');
    fields.address = { line:text(addr.line,'address.line',250), ward:text(addr.ward,'address.ward',100), district:text(addr.district,'address.district',100), province:text(addr.province,'address.province',100), countryCode };
  }
  if (!Object.keys(fields).length) bad('Cần ít nhất một trường cần cập nhật');
  return { expectedVersion:version(b.expectedVersion), fields };
}
