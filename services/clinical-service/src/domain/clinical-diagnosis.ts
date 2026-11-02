export const MAX_DIAGNOSES = 50;
export interface ClinicalDiagnosis {
  itemId: string;
  code: string | null;
  text: string;
  type: 'PRIMARY' | 'SECONDARY';
}
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const controls = /[\u0000-\u001f\u007f]/;
export class InvalidDiagnosisError extends Error {}
function bad(message: string): never {
  throw new InvalidDiagnosisError(message);
}

// Structural rules only. This does not certify any diagnosis/code against an ICD catalogue.
export function normalizeDiagnoses(value: unknown): ClinicalDiagnosis[] {
  if (!Array.isArray(value) || value.length > MAX_DIAGNOSES)
    bad('diagnoses phải là mảng tối đa 50 chẩn đoán');
  const ids = new Set<string>(),
    codes = new Set<string>(),
    uncodedTexts = new Set<string>();
  const result = value.map((raw: unknown, index): ClinicalDiagnosis => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      bad(`Chẩn đoán ${index + 1} phải là object`);
    const d = raw as Record<string, unknown>;
    if (Object.keys(d).some((k) => !['itemId', 'code', 'text', 'type'].includes(k)))
      bad('Chẩn đoán có trường không được phép');
    if (typeof d.itemId !== 'string' || !uuid.test(d.itemId)) bad('itemId phải là UUIDv4');
    const itemId = d.itemId.toLowerCase();
    if (ids.has(itemId)) bad('itemId bị trùng trong phiếu');
    ids.add(itemId);
    if (
      typeof d.text !== 'string' ||
      !d.text.trim() ||
      d.text.trim().length > 500 ||
      controls.test(d.text)
    )
      bad('text phải có 1–500 ký tự, không chứa ký tự điều khiển');
    const text = d.text.trim();
    if (
      d.code !== null &&
      d.code !== undefined &&
      (typeof d.code !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$/.test(d.code.trim()))
    )
      bad('code phải là null hoặc mã 1–30 ký tự chữ/số/dấu chấm/gạch nối/gạch dưới');
    const code =
      d.code === null || d.code === undefined ? null : (d.code as string).trim().toUpperCase();
    if (code !== null) {
      if (codes.has(code)) bad('Mã chẩn đoán bị trùng trong phiếu');
      codes.add(code);
    } else {
      const label = text.toLocaleLowerCase('vi').replace(/\s+/g, ' ');
      if (uncodedTexts.has(label)) bad('Chẩn đoán không mã bị trùng nội dung');
      uncodedTexts.add(label);
    }
    if (d.type !== 'PRIMARY' && d.type !== 'SECONDARY') bad('type chỉ nhận PRIMARY hoặc SECONDARY');
    return { itemId, code, text, type: d.type };
  });
  if (result.length && result.filter((d) => d.type === 'PRIMARY').length !== 1)
    bad('Danh sách không rỗng phải có đúng một chẩn đoán PRIMARY');
  return result;
}
export function canonicalDiagnoses(items: readonly ClinicalDiagnosis[]): unknown[][] {
  return items.map((d) => [d.itemId, d.code, d.text, d.type]);
}
// Only missing legacy fields become []; explicit null or malformed data fails closed.
export function storedDiagnoses(value: unknown): ClinicalDiagnosis[] {
  if (value === undefined) return [];
  const normalized = normalizeDiagnoses(value);
  const raw = value as ClinicalDiagnosis[];
  if (
    raw.some((d) => !Object.hasOwn(d, 'code') || d.code === undefined) ||
    JSON.stringify(canonicalDiagnoses(raw)) !== JSON.stringify(canonicalDiagnoses(normalized))
  )
    bad('Chẩn đoán lưu trong DB chưa chuẩn hóa');
  return normalized;
}
