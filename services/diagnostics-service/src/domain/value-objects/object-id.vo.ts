import { fail } from '../errors.js';
/** An opaque logical ObjectId across service boundaries; never a cross-service Mongo reference. */
export type ObjectIdString = string;
export const OBJECT_ID_PATTERN = /^[a-f0-9]{24}$/i;
export function parseObjectId(value: unknown, field = 'id'): ObjectIdString {
  if (typeof value !== 'string' || !OBJECT_ID_PATTERN.test(value))
    fail('INVALID_INPUT', `${field} phải là ObjectId`, 400);
  return value.toLowerCase();
}
