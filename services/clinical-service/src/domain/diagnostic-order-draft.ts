export const MAX_DIAGNOSTIC_ITEMS = 50;
export interface DiagnosticItemInput {
  itemId: string;
  serviceId: string;
  expectedCatalogVersion: number;
  priority: 'ROUTINE' | 'URGENT';
  clinicalIndication: string;
}
export class DiagnosticInputError extends Error {}
export function diagnosticText(value: unknown, max: number): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim().length > max ||
    /[\u0000-\u001f\u007f]/.test(value)
  )
    throw new DiagnosticInputError(`Cần chuỗi 1–${max} ký tự không chứa ký tự điều khiển`);
  return value.trim();
}
export function normalizeDiagnosticItems(value: unknown): DiagnosticItemInput[] {
  if (!Array.isArray(value) || value.length > MAX_DIAGNOSTIC_ITEMS)
    throw new DiagnosticInputError('items phải là mảng tối đa 50 dịch vụ');
  const itemIds = new Set<string>(),
    serviceIds = new Set<string>();
  return value.map((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      throw new DiagnosticInputError('Dòng chỉ định phải là object');
    const r = raw as Record<string, unknown>;
    if (
      Object.keys(r).some(
        (k) =>
          ![
            'itemId',
            'serviceId',
            'expectedCatalogVersion',
            'priority',
            'clinicalIndication',
          ].includes(k),
      )
    )
      throw new DiagnosticInputError('Dòng chỉ định có trường không được phép');
    if (
      typeof r.itemId !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(r.itemId)
    )
      throw new DiagnosticInputError('itemId phải là UUIDv4');
    if (typeof r.serviceId !== 'string' || !/^[a-f0-9]{24}$/i.test(r.serviceId))
      throw new DiagnosticInputError('serviceId phải là ObjectId');
    const itemId = r.itemId.toLowerCase(),
      serviceId = r.serviceId.toLowerCase();
    if (itemIds.has(itemId) || serviceIds.has(serviceId))
      throw new DiagnosticInputError('Không trùng itemId/serviceId trong bản nháp');
    itemIds.add(itemId);
    serviceIds.add(serviceId);
    if (
      typeof r.expectedCatalogVersion !== 'number' ||
      !Number.isSafeInteger(r.expectedCatalogVersion) ||
      r.expectedCatalogVersion < 0 ||
      r.expectedCatalogVersion > 2147483647
    )
      throw new DiagnosticInputError('expectedCatalogVersion phải là số nguyên trong Int32');
    if (r.priority !== 'ROUTINE' && r.priority !== 'URGENT')
      throw new DiagnosticInputError('priority chỉ nhận ROUTINE hoặc URGENT');
    return {
      itemId,
      serviceId,
      expectedCatalogVersion: r.expectedCatalogVersion,
      priority: r.priority,
      clinicalIndication: diagnosticText(r.clinicalIndication, 1000),
    };
  });
}
export function canonicalDiagnosticItems(items: readonly DiagnosticItemInput[]) {
  return items.map((i) => [
    i.itemId,
    i.serviceId,
    i.expectedCatalogVersion,
    i.priority,
    i.clinicalIndication,
  ]);
}
