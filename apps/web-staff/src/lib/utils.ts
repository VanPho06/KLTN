import type { ReactNode } from 'react';
export const cn=(...items:(string|false|null|undefined)[])=>items.filter(Boolean).join(' ');
export const statusTone=(s:string):'green'|'orange'|'red'|'blue'|'purple'|'gray'=>{
  const v=s.toLowerCase();
  if(/đã (xác nhận|thanh toán|cấp phát|có kết quả)|hoàn tất|active|đang hoạt động|ổn định/.test(v))return 'green';
  if(/chờ|pending|một phần/.test(v))return 'orange';
  if(/khóa|locked|hủy|vắng|ưu tiên cao|thu phí|inactive/.test(v))return 'red';
  if(/đang thực hiện|đang khám|đang gọi/.test(v))return 'blue';
  if(/ưu tiên/.test(v))return 'purple';
  return 'gray';
};
export type NavDef={id:string;label:string;icon:ReactNode;path:string};
export function downloadCsv(filename:string,headers:string[],rows:(string|number)[][]){
  const content='\uFEFF'+[headers,...rows].map(row=>row.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')).join('\r\n');
  const url=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
