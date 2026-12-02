import {
  observationType,
  observationValue,
  ObservationRuleError,
} from '../../domain/clinical-observation.js';
import type { ObservationCommand, ObservationBatchCommand } from '../ports/clinical-observation.repository.js';
import { ClinicalError } from '../errors/clinical.error.js';
import { object, id } from './clinical-input.js';
function bad(message: string): never {
  throw new ClinicalError('INVALID_INPUT', message);
}
function version(v: unknown, max: number) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v > max)
    bad('Version phải là số nguyên không âm trong giới hạn Int32');
  return v;
}
function timestamp(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    bad('measuredAt phải là ISO UTC kết thúc bằng Z');
  const normalized = new Date(value).toISOString();
  if (normalized.slice(0, 19) !== value.slice(0, 19)) bad('measuredAt có ngày/giờ không tồn tại');
  return normalized;
}
export function parseObservationCommand(
  action: 'RECORD' | 'CORRECT' | 'VOID',
  input: unknown,
  key: unknown,
  target?: unknown,
): ObservationCommand {
  try {
    const fields =
      action === 'RECORD'
        ? ['observationType', 'value', 'measuredAt']
        : action === 'CORRECT'
          ? ['value', 'measuredAt', 'reason']
          : ['reason'];
    const b = object(input, ['expectedVersion', 'expectedVisitVersion', ...fields]);
    if (
      typeof key !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key)
    )
      bad('Cần Idempotency-Key UUIDv4');
    const base = {
      expectedVersion: version(b.expectedVersion, 2147483646),
      expectedVisitVersion: version(b.expectedVisitVersion, 2147483647),
      idempotencyKey: key.toLowerCase(),
    };
    if (action === 'RECORD') {
      const type = observationType(b.observationType);
      return {
        ...base,
        action,
        observationType: type,
        value: observationValue(type, b.value),
        measuredAt: timestamp(b.measuredAt),
      };
    }
    if (
      typeof b.reason !== 'string' ||
      b.reason.trim().length < 5 ||
      b.reason.length > 2000 ||
      /[\u0000-\u001f\u007f]/.test(b.reason)
    )
      bad('Lý do cần 5–2000 ký tự và không chứa ký tự điều khiển');
    const common = { ...base, targetId: id(target), reason: b.reason.trim() };
    if (action === 'VOID') return { ...common, action };
    // Type-specific validation is done against the original observation inside the transaction.
    const value = object(b.value, ['number', 'systolic', 'diastolic', 'unit']);
    if (typeof value.unit !== 'string' || value.unit.length > 20) bad('value.unit không hợp lệ');
    const nums = ['number', 'systolic', 'diastolic'].filter((k) => Object.hasOwn(value, k));
    if (
      !nums.length ||
      nums.some((k) => typeof value[k] !== 'number' || !Number.isFinite(value[k]))
    )
      bad('value cần số hữu hạn');
    return { ...common, action, value: { ...value }, measuredAt: timestamp(b.measuredAt) };
  } catch (e) {
    if (e instanceof ObservationRuleError) bad(e.message);
    throw e;
  }
}
export function parseObservationBatch(input:unknown,key:unknown):ObservationBatchCommand {
  const b=object(input,['expectedVersion','expectedVisitVersion','measuredAt','items']);
  if(!Array.isArray(b.items)||b.items.length<1||b.items.length>7)bad('Cần 1–7 chỉ số sinh hiệu');
  const commands=b.items.map(raw=>{const item=object(raw,['observationType','value']);const c=parseObservationCommand('RECORD',{...item,expectedVersion:b.expectedVersion,expectedVisitVersion:b.expectedVisitVersion,measuredAt:b.measuredAt},key);if(c.action!=='RECORD')bad('Thao tác không hợp lệ');return c;});
  if(new Set(commands.map(x=>x.observationType)).size!==commands.length)bad('Không ghi trùng loại sinh hiệu trong một lần đo');
  const first=commands[0]!;
  return {expectedVersion:first.expectedVersion,expectedVisitVersion:first.expectedVisitVersion,idempotencyKey:first.idempotencyKey,items:commands.map(x=>({observationType:x.observationType,value:x.value,measuredAt:x.measuredAt})).sort((a,b)=>a.observationType.localeCompare(b.observationType))};
}
export function observationListView(query: unknown): 'current' | 'history' {
  const q = object(query, ['view']);
  if (q.view === undefined) return 'current';
  if (q.view !== 'current' && q.view !== 'history') bad('view phải là current hoặc history');
  return q.view;
}
// SHMS Clinical Workspace B patch: 1ef178b997e526948b453e57febb5fc961d5dd8b
