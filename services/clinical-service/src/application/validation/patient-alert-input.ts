import { alertContent, alertText, AlertRuleError } from '../../domain/patient-alert.js';
import type {
  AlertAction,
  PatientAlertCommand,
  AlertListQuery,
} from '../ports/patient-alert.repository.js';
import { ClinicalError } from '../errors/clinical.error.js';
import { id, object } from './clinical-input.js';
function bad(message: string): never {
  throw new ClinicalError('INVALID_INPUT', message);
}
function version(value: unknown, name: string, max = 2147483646) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max)
    bad(`${name} phải là số nguyên không âm trong giới hạn`);
  return value;
}
export function parsePatientAlert(
  action: AlertAction,
  body: unknown,
  key: unknown,
  target?: unknown,
): PatientAlertCommand {
  try {
    const fields = [
      'expectedVersion',
      'expectedVisitVersion',
      'afterCompletion',
      ...(action === 'CREATE' || action === 'UPDATE'
        ? ['alertType', 'code', 'description', 'severity']
        : []),
      ...(action !== 'CREATE' ? ['expectedAlertVersion', 'reason'] : []),
    ];
    const b = object(body, fields);
    if (
      typeof key !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key)
    )
      bad('Cần Idempotency-Key UUIDv4');
    if (b.afterCompletion !== undefined && (b.afterCompletion !== true || !['UPDATE','VOID'].includes(action))) bad('Chỉ hỗ trợ sửa/đánh dấu nhập nhầm cảnh báo hiện tại sau khám');
    const base = {
      ...(b.afterCompletion === true ? {afterCompletion:true as const} : {}),
      expectedVersion: version(b.expectedVersion, 'expectedVersion'),
      expectedVisitVersion: version(b.expectedVisitVersion, 'expectedVisitVersion', 2147483647),
      idempotencyKey: key.toLowerCase(),
    };
    if (action === 'CREATE')
      return {
        ...base,
        action,
        content: alertContent({
          alertType: b.alertType,
          code: b.code,
          description: b.description,
          severity: b.severity,
        }),
      };
    const edit = {
      ...base,
      targetId: id(target),
      expectedAlertVersion: version(b.expectedAlertVersion, 'expectedAlertVersion'),
      reason: alertText(b.reason, 'reason', 5, 2000),
    };
    if (action === 'UPDATE')
      return {
        ...edit,
        action,
        content: alertContent({
          alertType: b.alertType,
          code: b.code,
          description: b.description,
          severity: b.severity,
        }),
      };
    return { ...edit, action };
  } catch (e) {
    if (e instanceof AlertRuleError) bad(e.message);
    throw e;
  }
}
function positive(value: unknown, fallback: number, max: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !/^\d{1,6}$/.test(value)) bad('page/limit không hợp lệ');
  const n = Number(value);
  if (n < 1 || n > max) bad('page/limit vượt giới hạn');
  return n;
}
export function parseAlertList(query: unknown): AlertListQuery {
  const q = object(query, ['view', 'page', 'limit']);
  if (q.view !== undefined && q.view !== 'active' && q.view !== 'all')
    bad('view phải là active hoặc all');
  return {
    view: q.view ?? 'active',
    page: positive(q.page, 1, 10000),
    limit: positive(q.limit, 20, 50),
  };
}
export function parseAlertHistory(query: unknown) {
  const q = object(query, ['page', 'limit']);
  return { page: positive(q.page, 1, 10000), limit: positive(q.limit, 20, 50) };
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
