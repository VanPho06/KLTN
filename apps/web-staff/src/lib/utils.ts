import type { ReactNode } from 'react';
export const cn=(...items:(string|false|null|undefined)[])=>items.filter(Boolean).join(' ');
export const statusTone=(s:string):'green'|'orange'|'red'|'blue'|'purple'|'gray'=>{
  const v=s.trim().toLowerCase();
  if(/^(inactive|cancelled|canceled|revoked|failed|rejected|locked|entered_in_error)$/.test(v)||/khóa|hủy|thất bại|từ chối|thu hồi|ngừng hoạt động|vắng/.test(v))return 'red';
  if(/^(pending|requested|waiting|waiting_refund|reconciliation_required|partially_paid|partially_completed)$/.test(v)||/chờ|một phần|cần đối soát/.test(v))return 'orange';
  if(/^(chưa|không)s/.test(v))return 'gray';
  if(/^(active|paid|completed|signed|dispensed|verified)$/.test(v)||/đã (xác nhận|thanh toán|cấp phát|có kết quả|công bố|ký)|hoàn tất|hoàn thành|đang hoạt động|ổn định/.test(v))return 'green';
  if(/^(in_progress|in_examination|accepted|result_ready|approved)$/.test(v)||/đang thực hiện|đang khám|đang gọi|đã tiếp nhận|đã duyệt|có kết quả/.test(v))return 'blue';
  if(/ưu tiên/.test(v))return 'purple';
  return 'gray';
};
export type NavDef={id:string;label:string;icon:ReactNode;path:string};
export function downloadCsv(filename:string,headers:string[],rows:(string|number)[][]){
  const content='\uFEFF'+[headers,...rows].map(row=>row.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
