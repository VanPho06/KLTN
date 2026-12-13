export type DateRange = { start: string; end: string };
export type ReportRange = { from: string; to: string };
export const METHODS = ['CASH','CARD','BANK_TRANSFER'] as const;
export type Method = typeof METHODS[number];
export const METHOD_LABEL: Record<Method,string> = { CASH:'Tiền mặt',CARD:'Thẻ',BANK_TRANSFER:'Chuyển khoản' };
export interface CashflowReport extends ReportRange {
  currency:'VND'; collected:number; refunded:number; netCash:number; balanceDueCurrent:number;
  paymentCount:number; refundCount:number;
  byMethod:{method:Method;amount:number}[];
  refundByMethod?:{method:Method|'UNKNOWN';amount:number}[];
  dailyCashflow?:{date:string;collected:number;refunded:number;netCash:number}[];
  grossBilledByService:{serviceId:string;description:string;grossBilled:number}[];
}
const DAY = 86400000, VN_OFFSET = 7 * 3600000;
const dayMs = (value:string):number => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1000-01-01' || value > '9998-12-31') return NaN;
  const ms = Date.parse(value+'T00:00:00.000Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10) === value ? ms : NaN;
};
export function vietnamDay(now=Date.now()):string { return new Date(now+VN_OFFSET).toISOString().slice(0,10); }
export function presetRange(days:number,now=Date.now()):DateRange {
  if(!Number.isInteger(days)||days<1||days>92) throw Error('INVALID_REPORT_RANGE');
  const end=vietnamDay(now);return { start:new Date(dayMs(end)-(days-1)*DAY).toISOString().slice(0,10),end };
}
export function reportRange(range:DateRange):ReportRange {
  const a=dayMs(range.start),b=dayMs(range.end);
  if(!Number.isFinite(a)||!Number.isFinite(b))throw Error('Ngày báo cáo không hợp lệ.');
  if(a>b)throw Error('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
  if(b-a+DAY>92*DAY)throw Error('Khoảng báo cáo tối đa 92 ngày (bao gồm cả hai ngày).');
  return {from:new Date(a-VN_OFFSET).toISOString(),to:new Date(b+DAY-VN_OFFSET).toISOString()};
}
export function sameRange(a:DateRange,b:DateRange):boolean{return a.start===b.start&&a.end===b.end;}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const money=(v:unknown,signed=false):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&Math.abs(v)<=1e12&&(signed||v>=0);
const count=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=10000;
export function parseCashflow(raw:unknown,range:ReportRange):CashflowReport {
  const invalid=()=>{throw Error('Phản hồi báo cáo S6 không hợp lệ. Không hiển thị hoặc xuất số liệu.');};
  if(!object(raw)||!object(raw.data))return invalid();
  const r=raw.data;
  if(r.currency!=='VND'||r.from!==range.from||r.to!==range.to||!money(r.collected)||!money(r.refunded)||!money(r.netCash,true)||!money(r.balanceDueCurrent)||!count(r.paymentCount)||!count(r.refundCount)||r.netCash!==r.collected-r.refunded||!Array.isArray(r.byMethod)||r.byMethod.length!==3||!Array.isArray(r.grossBilledByService))return invalid();
  const seen=new Set<string>(),byMethod:CashflowReport['byMethod']=[];
  for(const m of r.byMethod){if(!object(m)||!METHODS.includes(m.method as Method)||seen.has(String(m.method))||!money(m.amount))return invalid();seen.add(String(m.method));byMethod.push({method:m.method as Method,amount:m.amount});}
  if(byMethod.reduce((s,m)=>s+m.amount,0)!==r.collected)return invalid();
  const services:CashflowReport['grossBilledByService']=[],ids=new Set<string>();
  for(const s of r.grossBilledByService){if(!object(s)||typeof s.serviceId!=='string'||! /^[a-f0-9]{24}$/i.test(s.serviceId)||ids.has(s.serviceId)||typeof s.description!=='string'||!s.description.trim()||!money(s.grossBilled))return invalid();ids.add(s.serviceId);services.push({serviceId:s.serviceId,description:s.description,grossBilled:s.grossBilled});}
  let refundByMethod:CashflowReport['refundByMethod'];if(r.refundByMethod!==undefined){if(!Array.isArray(r.refundByMethod)||r.refundByMethod.length!==4)return invalid();const seenRefund=new Set<string>();refundByMethod=[];for(const m of r.refundByMethod){if(!object(m)||!['CASH','CARD','BANK_TRANSFER','UNKNOWN'].includes(String(m.method))||seenRefund.has(String(m.method))||!money(m.amount))return invalid();seenRefund.add(String(m.method));refundByMethod.push({method:m.method as Method|'UNKNOWN',amount:m.amount});}if(refundByMethod.reduce((n,m)=>n+m.amount,0)!==r.refunded)return invalid();}
  let dailyCashflow:CashflowReport['dailyCashflow'];if(r.dailyCashflow!==undefined){const days:string[]=[];for(let ms=Math.floor((Date.parse(range.from)+VN_OFFSET)/DAY)*DAY-VN_OFFSET;ms<Date.parse(range.to);ms+=DAY)days.push(vietnamDay(ms));if(!Array.isArray(r.dailyCashflow)||r.dailyCashflow.length!==days.length)return invalid();dailyCashflow=[];for(let i=0;i<days.length;i++){const d:unknown=r.dailyCashflow[i];if(!object(d)||d.date!==days[i]||!money(d.collected)||!money(d.refunded)||!money(d.netCash,true)||d.netCash!==d.collected-d.refunded)return invalid();dailyCashflow.push({date:days[i],collected:d.collected,refunded:d.refunded,netCash:d.netCash});}if(dailyCashflow.reduce((n,x)=>n+x.collected,0)!==r.collected||dailyCashflow.reduce((n,x)=>n+x.refunded,0)!==r.refunded||dailyCashflow.reduce((n,x)=>n+x.netCash,0)!==r.netCash)return invalid();}
  return {...(dailyCashflow?{dailyCashflow}:{}),...(refundByMethod?{refundByMethod}:{}),...range,currency:'VND',collected:r.collected,refunded:r.refunded,netCash:r.netCash,balanceDueCurrent:r.balanceDueCurrent,paymentCount:r.paymentCount,refundCount:r.refundCount,byMethod,grossBilledByService:services};
}
export const formatVnd=(v:number)=>new Intl.NumberFormat('vi-VN').format(v)+' ₫';
export function sortedServices(r:CashflowReport){return [...r.grossBilledByService].sort((a,b)=>b.grossBilled-a.grossBilled||a.serviceId.localeCompare(b.serviceId));}
export function reportRows(r:CashflowReport,dates:DateRange,observedAt:string):(string|number)[][] {
  return [ ['Báo cáo tài chính S6','', '', ''],['Từ ngày (Việt Nam)',dates.start],['Đến ngày (Việt Nam, bao gồm)',dates.end],['Từ UTC (bao gồm)',r.from],['Đến UTC (không bao gồm)',r.to],['Tải dữ liệu lúc UTC',observedAt],['Đơn vị','VND'],['Chỉ tiêu','Giá trị','Phạm vi'],['Tổng tiền đã thu',r.collected,'Trong kỳ'],['Tổng tiền hoàn trả',r.refunded,'Trong kỳ'],['Thực thu',r.netCash,'Trong kỳ'],['Công nợ hiện tại',r.balanceDueCurrent,'Toàn cơ sở, không giới hạn kỳ'],['Số giao dịch thanh toán',r.paymentCount,'Trong kỳ'],['Số giao dịch hoàn tiền',r.refundCount,'Trong kỳ'],[],['Phương thức','Tiền thu (VND)'],...r.byMethod.map(m=>[METHOD_LABEL[m.method],m.amount]),[],['Phương thức hoàn','Tiền hoàn (VND)'],...(r.refundByMethod??[]).map(m=>[m.method==='UNKNOWN'?'Dữ liệu cũ chưa rõ':METHOD_LABEL[m.method],m.amount]),[],['Service ID','Dịch vụ','Giá trị lập hóa đơn gộp (VND)'],...sortedServices(r).map(s=>[s.serviceId,s.description,s.grossBilled]),[],['Ngày (Việt Nam)','Tiền thu (VND)','Tiền hoàn (VND)','Dòng tiền thuần (VND)'],...(r.dailyCashflow??[]).map(d=>[d.date,d.collected,d.refunded,d.netCash])];
}
// CSV injection prevention for strings only; preserve negative monetary numbers as numbers.
export function encodeCsv(rows:(string|number)[][]):string {
  return '\uFEFF'+rows.map(row=>row.map(v=>{if(typeof v==='number')return String(v);const safe=/^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/.test(v)?"'"+v:v;return '"'+safe.replaceAll('"','""')+'"';}).join(',')).join('\r\n')+'\r\n';
}
