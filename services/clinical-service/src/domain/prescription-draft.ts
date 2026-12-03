import {rxScheduleError} from './prescription-schedule-policy.js';
export interface PrescriptionItemInput {
  itemId: string;
  drugId: string;
  dose: string;
  frequency: string;
  timesOfDay: string[];
  durationDays: number;
  prescribedQuantity: string;
  instruction: string;
}
export class PrescriptionInputError extends Error {}
function bad(message: string): never {
  throw new PrescriptionInputError(message);
}
export function decimalText(value: unknown, allowZero = false): string {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,8})(\.\d{1,6})?$/.test(value))
    bad('Số thập phân phải là chuỗi, tối đa 9 chữ số nguyên và 6 chữ số lẻ');
  if (!allowZero && BigInt(value.replace('.', '')) === 0n) bad('Giá trị phải lớn hơn 0');
  return value.includes('.') ? value.replace(/0+$/, '').replace(/\.$/, '') : value;
}
export function prescriptionText(value: unknown, max: number): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim().length > max ||
    /[\u0000-\u001f\u007f]/.test(value)
  )
    bad(`Cần chuỗi 1–${max} ký tự không chứa ký tự điều khiển`);
  return value.trim();
}
export function normalizePrescriptionItems(value: unknown): PrescriptionItemInput[] {
  if (!Array.isArray(value) || value.length > 100) bad('items phải là mảng tối đa 100 dòng');
  const ids = new Set<string>(),
    drugs = new Set<string>();
  return value.map((raw: unknown) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) bad('Mỗi dòng toa phải là object');
    const x = raw as Record<string, unknown>;
    if (
      Object.keys(x).some(
        (k) =>
          ![
            'itemId',
            'drugId',
            'dose',
            'frequency',
            'timesOfDay',
            'durationDays',
            'prescribedQuantity',
            'instruction',
          ].includes(k),
      )
    )
      bad('Dòng toa có trường không cho phép');
    if (
      typeof x.itemId !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(x.itemId)
    )
      bad('itemId phải là UUIDv4');
    if (typeof x.drugId !== 'string' || !/^[a-f0-9]{24}$/i.test(x.drugId))
      bad('drugId phải là ObjectId dạng chuỗi');
    const itemId = x.itemId.toLowerCase(),
      drugId = x.drugId.toLowerCase();
    if (ids.has(itemId) || drugs.has(drugId)) bad('Không trùng itemId hoặc drugId trong toa nháp');
    ids.add(itemId);
    drugs.add(drugId);
    if (
      typeof x.durationDays !== 'number' ||
      !Number.isSafeInteger(x.durationDays) ||
      x.durationDays < 1 ||
      x.durationDays > 365
    )
      bad('durationDays phải là số nguyên 1–365');
    if (
      !Array.isArray(x.timesOfDay) ||
      x.timesOfDay.length > 24 ||
      x.timesOfDay.some((t) => typeof t !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) ||
      new Set(x.timesOfDay).size !== x.timesOfDay.length
    )
      bad('timesOfDay gồm tối đa 24 mốc HH:mm, không trùng');
    const item = {
      itemId,
      drugId,
      dose: decimalText(x.dose),
      frequency: prescriptionText(x.frequency, 200),
      timesOfDay: [...x.timesOfDay].sort(),
      durationDays: x.durationDays,
      prescribedQuantity: decimalText(x.prescribedQuantity),
      instruction: prescriptionText(x.instruction, 1000),
    };
    const scheduleError=rxScheduleError(item);if(scheduleError)bad(scheduleError);
    return item;
  });
}
export function canonicalPrescriptionItems(items: readonly PrescriptionItemInput[]): unknown[][] {
  return items.map((i) => [
    i.itemId,
    i.drugId,
    i.dose,
    i.frequency,
    i.timesOfDay,
    i.durationDays,
    i.prescribedQuantity,
    i.instruction,
  ]);
}
