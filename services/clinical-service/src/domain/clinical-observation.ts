export const OBSERVATION_TYPES = [
  'HEIGHT',
  'WEIGHT',
  'TEMPERATURE',
  'BLOOD_PRESSURE',
  'HEART_RATE',
  'RESPIRATORY_RATE',
  'SPO2',
] as const;
export type ObservationType = (typeof OBSERVATION_TYPES)[number];
export const OBSERVATION_UNITS = {
  HEIGHT: 'cm',
  WEIGHT: 'kg',
  TEMPERATURE: 'Cel',
  BLOOD_PRESSURE: 'mm[Hg]',
  HEART_RATE: '/min',
  RESPIRATORY_RATE: '/min',
  SPO2: '%',
} as const;
export type ObservationValue =
  | { number: number; unit: string }
  | { systolic: number; diastolic: number; unit: string };
export type ObservationStatus = 'FINAL' | 'CORRECTED' | 'ENTERED_IN_ERROR';
export const MAX_VISIT_OBSERVATIONS = 200; // Includes correction/void records; never silently truncate.
export class ObservationRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ObservationRuleError';
  }
}
function bad(message: string): never {
  throw new ObservationRuleError(message);
}
function numeric(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1_000_000)
    bad('Giá trị phải là số hữu hạn trong giới hạn kỹ thuật ±1.000.000');
  return Object.is(value, -0) ? 0 : value;
}
export function observationType(value: unknown): ObservationType {
  if (typeof value !== 'string' || !(OBSERVATION_TYPES as readonly string[]).includes(value))
    bad('Loại quan sát chưa được hỗ trợ');
  return value as ObservationType;
}
// Shape/unit/domain checks, NOT clinical normal ranges, diagnosis or triage.
export function observationValue(type: ObservationType, value: unknown): ObservationValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) bad('value phải là object');
  const v = value as Record<string, unknown>;
  const keys = type === 'BLOOD_PRESSURE' ? ['systolic', 'diastolic', 'unit'] : ['number', 'unit'];
  if (
    Object.keys(v).length !== keys.length ||
    keys.some((k) => !Object.hasOwn(v, k)) ||
    v.unit !== OBSERVATION_UNITS[type]
  )
    bad(`value cần đúng cấu trúc và đơn vị ${OBSERVATION_UNITS[type]}`);
  if (type === 'BLOOD_PRESSURE') {
    const systolic = numeric(v.systolic),
      diastolic = numeric(v.diastolic);
    if (
      systolic < 0 ||
      diastolic < 0 ||
      !Number.isInteger(systolic) ||
      !Number.isInteger(diastolic)
    )
      bad('Huyết áp cần hai số nguyên không âm');
    return { systolic, diastolic, unit: OBSERVATION_UNITS[type] };
  }
  const number = numeric(v.number);
  if ((type === 'HEIGHT' || type === 'WEIGHT') && number <= 0)
    bad('Chiều cao/cân nặng phải lớn hơn 0');
  if (
    (type === 'HEART_RATE' || type === 'RESPIRATORY_RATE') &&
    (number < 0 || !Number.isInteger(number))
  )
    bad('Nhịp phải là số nguyên không âm');
  if (type === 'SPO2' && (number < 0 || number > 100)) bad('Giá trị phần trăm phải từ 0 đến 100');
  return { number, unit: OBSERVATION_UNITS[type] };
}
export function canonicalObservationValue(value: ObservationValue): unknown[] {
  return 'number' in value
    ? ['number', value.number, value.unit]
    : ['blood-pressure', value.systolic, value.diastolic, value.unit];
}
export function validateMeasurementTime(
  measuredAt: Date,
  now: Date,
  serviceDate: string,
  timeZone: string,
) {
  if (!Number.isFinite(measuredAt.getTime()) || measuredAt.getTime() > now.getTime() + 60_000)
    bad('Thời điểm đo không hợp lệ hoặc ở tương lai quá 60 giây');
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(measuredAt);
  const get = (kind: string) => parts.find((p) => p.type === kind)?.value;
  if (`${get('year')}-${get('month')}-${get('day')}` !== serviceDate)
    bad('Thời điểm đo phải thuộc ngày của lượt khám theo múi giờ cơ sở');
}
