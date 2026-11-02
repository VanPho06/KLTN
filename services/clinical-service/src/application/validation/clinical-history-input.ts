import { ClinicalError } from '../errors/clinical.error.js';
import { object } from './clinical-input.js';

export function parseHistoryQuery(value: unknown): { limit: number; cursor: string | null } {
  const q = object(value, ['limit', 'cursor']);
  const limit =
    q.limit === undefined
      ? 20
      : typeof q.limit === 'string' && /^[1-9]\d?$/.test(q.limit)
        ? Number(q.limit)
        : NaN;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50)
    throw new ClinicalError('INVALID_INPUT', 'limit phải là số nguyên từ 1 đến 50');
  if (
    q.cursor !== undefined &&
    (typeof q.cursor !== 'string' || !/^[A-Za-z0-9_-]{1,1024}$/.test(q.cursor))
  )
    throw new ClinicalError('INVALID_INPUT', 'cursor không hợp lệ');
  return { limit, cursor: (q.cursor as string | undefined) ?? null };
}
