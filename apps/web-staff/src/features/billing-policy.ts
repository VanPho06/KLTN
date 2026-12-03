export const billingTabs = [
  { id: 'overview', label: 'Tổng quan', permission: 'bil.report.read' },
  { id: 'charges', label: 'Thu ngân', permission: 'bil.charge.read' },
  { id: 'invoices', label: 'Hóa đơn', permission: 'bil.invoice.read' },
  { id: 'refunds', label: 'Hoàn tiền', permission: 'bil.invoice.read' },
  { id: 'approvals', label: 'Phê duyệt', permission: 'bil.invoice.read' },
  { id: 'transactions', label: 'Giao dịch', permission: 'bil.invoice.read' },
  { id: 'prices', label: 'Bảng giá', permission: 'bil.price.read' },
  { id: 'integration', label: 'Đối soát & đồng bộ', permission: 'bil.integration.manage' },
] as const;
export type BillingTab = typeof billingTabs[number]['id'];
export const validId = (s: string) => /^[a-f0-9]{24}$/.test(s);
export const validMoney = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000_000_000;
export function toInstant(value: string): string {
  // datetime-local is interpreted in the workstation's local timezone, then sent as UTC.
  const date = new Date(value);
  if (!value || !Number.isFinite(date.getTime())) throw new Error('Thời điểm không hợp lệ');
  return date.toISOString();
}
export function localInput(iso: string): string {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset()*60000).toISOString().slice(0,23);
}
export function priceItems(rows: readonly {serviceId:string; price:string}[]) {
  const items = rows.map(r=>({serviceId:r.serviceId.trim(),price:r.price.trim()===''?NaN:Number(r.price)}));
  if (!items.length || items.length>1000 || items.some(r=>!validId(r.serviceId)||!validMoney(r.price)) || new Set(items.map(r=>r.serviceId)).size!==items.length) throw new Error('Cần 1–1000 dịch vụ khác nhau, ID hợp lệ và giá nguyên đồng không âm.');
  return items;
}
export function invoiceChargeIds(rows: readonly {id:string;patientId:string;visitId:string;status:string;invoiceId:string|null}[]) {
  if (!rows.length || rows.length>500 || new Set(rows.map(r=>r.id)).size!==rows.length || rows.some(r=>!validId(r.id)||r.status!=='ACTIVE'||r.invoiceId!==null||r.patientId!==rows[0].patientId||r.visitId!==rows[0].visitId)) throw new Error('Chọn 1–500 khoản phải thu ACTIVE, chưa lập hóa đơn, cùng bệnh nhân và lượt khám.');
  return rows.map(r=>r.id);
}
// SHMS Billing Workspace B patch: v1
