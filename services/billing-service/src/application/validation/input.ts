import { check } from '../../domain/errors.js';
import { Money } from '../../domain/value-objects/money.vo.js';
export function obj(v: unknown, allowed: readonly string[]): Record<string, unknown> { check(v !== null && typeof v === 'object' && !Array.isArray(v), 'INVALID_INPUT', 'Body phải là object', 400); const r = v as Record<string, unknown>; check(Object.keys(r).every(k => allowed.includes(k)), 'INVALID_INPUT', 'Có trường không được phép', 400); return r; }
export function id(v: unknown): string { check(typeof v === 'string' && /^[a-f0-9]{24}$/.test(v), 'INVALID_ID', 'ID không hợp lệ', 400); return v; }
export function text(v: unknown, min = 1, max = 200): string { check(typeof v === 'string' && v.trim().length >= min && v.trim().length <= max && !/[\x00-\x1f\x7f]/.test(v), 'INVALID_TEXT', 'Chuỗi không hợp lệ', 400); return v.trim(); }
export function version(v: unknown): number { check(typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 2147483647, 'INVALID_VERSION', 'Version không hợp lệ', 400); return v; }
export function instant(v: unknown): string { check(typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v, 'INVALID_DATE', 'Cần ISO UTC có milliseconds', 400); return v; }
export function key(v: unknown): string { check(typeof v === 'string' && /^[A-Za-z0-9._:-]{8,120}$/.test(v), 'INVALID_IDEMPOTENCY_KEY', 'Khóa idempotency không hợp lệ', 400); return v; }
export function amount(v: unknown): number { return Money.of(v).value; }
export function positive(v: unknown): number { const n = amount(v); check(n > 0, 'INVALID_AMOUNT', 'Số tiền phải dương', 400); return n; }
export function reason(v: unknown): string { return text(v, 10, 2000); }
export function ids(v: unknown, max: number): string[] { check(Array.isArray(v) && v.length > 0 && v.length <= max, 'INVALID_LIST', 'Danh sách không hợp lệ', 400); const a = v.map(id); check(new Set(a).size === a.length, 'DUPLICATE_ID', 'ID bị trùng', 400); return a; }
export function decision(v: unknown): boolean { check(typeof v === 'boolean', 'INVALID_DECISION', 'approve phải là boolean', 400); return v; }
