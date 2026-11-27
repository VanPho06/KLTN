import { fail } from '../errors.js';
export const CONTROL = /[\u0000-\u001f\u007f]/;
export function nonEmptyText(value: unknown, field: string, max = 200): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || CONTROL.test(value))
    fail('INVALID_INPUT', `${field} không hợp lệ`, 400);
  return value.trim();
}
export function boundedInteger(value: unknown, field: string, min = 0, max = 2147483646): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
    fail('INVALID_INPUT', `${field} phải là số nguyên ${min}–${max}`, 400);
  return value;
}
export function plainObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    fail('INVALID_INPUT', 'Yêu cầu JSON object', 400);
  return value as Record<string, unknown>;
}
export function allowedKeys(body: Record<string, unknown>, allowed: readonly string[]): void {
  if (Object.keys(body).some(k => !allowed.includes(k)))
    fail('INVALID_INPUT', 'Body có trường không được phép', 400);
}
export function isoUtcTimestamp(value: unknown, field: string): string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value)
    fail('INVALID_INPUT', `${field} phải ISO UTC`, 400);
  return value;
}
