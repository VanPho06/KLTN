import { useState,type FormEvent } from 'react';
import {Bar,Line,XAxis,YAxis,CartesianGrid,Tooltip,Legend,ResponsiveContainer,ComposedChart} from 'recharts';
import { useQuery } from '@tanstack/react-query';
import { BarChart3,Download,Printer,RefreshCw } from 'lucide-react';
import { PageHead,Panel } from '../components/UI';
import { useAuth } from '../lib/AuthContext';
import { useStaffAccess } from '../lib/staff-access';
import { useActionAccess } from '../lib/action-access';
import { billingError } from '../features/billing-api';
import { getCashflow } from '../features/report-api';
import { presetRange,reportRange,sameRange,formatVnd,METHOD_LABEL,sortedServices,reportRows,encodeCsv,type DateRange,type CashflowReport } from '../features/report-policy';
const PERMISSION='bil.report.read';
function downloadReport(rows:(string|number)[][],dates:DateRange){
  const url=URL.createObjectURL(new Blob([encodeCsv(rows)],{type:'text/csv;charset=utf-8'}));
  const link=document.createElement('a');link.href=url;link.download=`bao-cao-tai-chinh-${dates.start}-${dates.end}.csv`;
  document.body.append(link);try{link.click();}finally{link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);}
}
function printReport(rows:(string|number)[][]){
  const popup=window.open('','_blank','popup,width=900,height=800');
  if(!popup)throw Error('Trình duyệt đã chặn cửa sổ in. Hãy cho phép popup và thử lại.');
  popup.opener=null;const d=popup.document;d.title='Báo cáo tài chính S6';d.documentElement.lang='vi';
  const style=d.createElement('style');style.textContent='body{font:13px Arial,sans-serif;padding:20px;color:#111}table{border-collapse:collapse;width:100%}td{border:1px solid #bbb;padding:6px;overflow-wrap:anywhere}tr{break-inside:avoid}h1{font-size:20px}@media print{body{padding:0}}';d.head.append(style);
  const h=d.createElement('h1');h.textContent='SHMS – Báo cáo tài chính';d.body.append(h);
  const t=d.createElement('table');for(const values of rows){const tr=t.insertRow();for(const value of values){tr.insertCell().textContent=String(value);}}d.body.append(t);popup.focus();popup.print();
}
const metrics=(r:CashflowReport)=>[
  {key:'collected',title:'Tổng tiền đã thu',value:r.collected,note:'Thanh toán đã xác nhận trong kỳ'},
  {key:'refunded',title:'Tổng tiền hoàn trả',value:r.refunded,note:'Hoàn tiền đã hoàn tất trong kỳ'},
  {key:'netCash',title:'Thực thu',value:r.netCash,note:'Tiền thu − tiền hoàn trả; không phải lợi nhuận'},
  {key:'balanceDueCurrent',title:'Công nợ hiện tại',value:r.balanceDueCurrent,note:'Toàn cơ sở, không giới hạn theo kỳ báo cáo'},
];
function ReportBody({report:r}:{report:CashflowReport}){
  const services=sortedServices(r),max=services[0]?.grossBilled??0;
  return <div data-testid="report-data" className="space-y-4">
    <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">{metrics(r).map(m=><section key={m.key} className="panel p-4 min-w-0"><p className="text-sm font-semibold text-slate-600">{m.title}</p><p data-testid={'report-'+m.key} data-value={m.value} className={`mt-2 text-xl font-extrabold break-words ${m.value<0?'text-rose-700':'text-slate-900'}`}>{formatVnd(m.value)}</p><p className="text-xs text-slate-500 mt-2">{m.note}</p></section>)}</div>
    <div className="grid sm:grid-cols-2 gap-3"><section className="panel p-4">Số giao dịch thanh toán <strong className="float-right" data-testid="report-paymentCount" data-value={r.paymentCount}>{r.paymentCount}</strong></section><section className="panel p-4">Số giao dịch hoàn tiền <strong className="float-right" data-testid="report-refundCount" data-value={r.refundCount}>{r.refundCount}</strong></section></div>
    <Panel title="Dòng tiền theo ngày"><p className="muted mb-3">Tiền thu và hoàn tiền theo thời điểm xác nhận/hoàn tất (UTC+7), không phải giá trị lập hóa đơn.</p>{r.dailyCashflow?<div className="w-full h-72 min-w-0"><ResponsiveContainer width="100%" height="100%"><ComposedChart data={r.dailyCashflow}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="date" tickFormatter={v=>String(v).slice(5)} minTickGap={20}/><YAxis tickFormatter={v=>Number(v).toLocaleString('vi-VN')}/><Tooltip/><Legend/><Bar dataKey="collected" name="Thu" fill="#0d9488"/><Bar dataKey="refunded" name="Hoàn" fill="#f59e0b"/><Line type="monotone" dataKey="netCash" name="Thuần" stroke="#2563eb" dot={false}/></ComposedChart></ResponsiveContainer></div>:<p className="muted">Chưa có dữ liệu dòng tiền theo ngày từ S6.</p>}</Panel>
    <Panel title="Tiền thu theo phương thức thanh toán" icon={<BarChart3 size={18}/>}><p className="text-xs text-slate-500 mb-4">Tiền thu gộp trước hoàn tiền. Tỷ lệ tính trên tổng tiền đã thu.</p><div className="space-y-4">{r.byMethod.map(m=>{const share=r.collected?m.amount/r.collected*100:0;return <div key={m.method} data-testid={'report-method-'+m.method} data-value={m.amount}><div className="flex flex-wrap justify-between gap-2 text-sm"><b>{METHOD_LABEL[m.method]}</b><span>{formatVnd(m.amount)} · {share.toLocaleString('vi-VN',{maximumFractionDigits:1})}%</span></div><div className="h-3 bg-slate-100 rounded mt-2 overflow-hidden" aria-hidden="true"><div className="h-full bg-blue-600 rounded" style={{width:`${share}%`}}/></div></div>;})}</div>{r.collected===0&&<p className="text-sm text-slate-500 mt-4">Không có khoản thu trong kỳ.</p>}</Panel>
    <Panel title="Giá trị lập hóa đơn theo dịch vụ" icon={<BarChart3 size={18}/>}><p className="text-xs text-slate-500 mb-4">Giá trị gộp của hóa đơn đã phát hành trong kỳ, chưa trừ giảm giá, chưa cộng/trừ điều chỉnh; không phải doanh thu đã thu theo dịch vụ.</p>{services.length===0?<p data-testid="report-no-services" className="text-sm text-slate-500">Không có dịch vụ được lập hóa đơn trong kỳ.</p>:<div className="table-shell"><table className="data-table"><thead><tr><th>Dịch vụ</th><th>Giá trị lập hóa đơn (VND)</th><th>Tương quan</th></tr></thead><tbody>{services.map(s=><tr key={s.serviceId} data-testid={'report-service-'+s.serviceId} data-value={s.grossBilled}><td><b className="break-words">{s.description}</b><div className="text-xs text-slate-500 break-all">{s.serviceId}</div></td><td className="whitespace-nowrap">{formatVnd(s.grossBilled)}</td><td><div aria-hidden="true" className="min-w-[80px] h-3 bg-slate-100 rounded overflow-hidden"><div className="h-full bg-teal-600 rounded" style={{width:`${max?s.grossBilled/max*100:0}%`}}/></div></td></tr>)}</tbody></table></div>}</Panel>
  </div>;
}
function Workspace({accountId}:{accountId:string}){
  const access=useStaffAccess(),actions=useActionAccess();
  const [draft,setDraft]=useState(()=>presetRange(7));const [applied,setApplied]=useState(draft);const [error,setError]=useState('');
  let validation='';try{reportRange(draft);}catch(e){validation=e instanceof Error?e.message:'Khoảng thời gian không hợp lệ.';}
  const range=reportRange(applied),matches=sameRange(draft,applied),allowed=access.can(PERMISSION);
  const query=useQuery({queryKey:['financial-report',accountId,range.from,range.to],queryFn:({signal})=>getCashflow(range,signal),enabled:allowed,retry:false,staleTime:0,refetchOnMount:'always',refetchOnWindowFocus:true});
  const data=allowed&&matches&&!validation&&query.isSuccess&&!query.isFetching?query.data:undefined;
  const canExport=!!data&&actions.can(PERMISSION);
  const load=(e:FormEvent<HTMLFormElement>)=>{e.preventDefault();if(validation||!actions.canNow(PERMISSION))return;setError('');if(matches)void query.refetch();else setApplied({...draft});};
  const exportCurrent=(kind:'csv'|'print')=>{if(!data||!actions.canNow(PERMISSION))return;setError('');try{const rows=reportRows(data,applied,new Date(query.dataUpdatedAt).toISOString());if(kind==='csv')downloadReport(rows,applied);else printReport(rows);}catch(e){setError(e instanceof Error?e.message:'Không thể xuất báo cáo.');}};
  return <>
    <PageHead title="Báo cáo tài chính" desc="Số liệu chính thức từ Billing Service S6 · VND · Múi giờ Việt Nam (UTC+7)." actions={<><button type="button" data-testid="report-export" data-required-permission={PERMISSION} className="btn-soft" disabled={!canExport} onClick={()=>exportCurrent('csv')}><Download size={16}/>Xuất CSV</button><button type="button" data-testid="report-print" data-required-permission={PERMISSION} className="btn-soft" disabled={!canExport} onClick={()=>exportCurrent('print')}><Printer size={16}/>In báo cáo</button></>}/>
    <Panel title="Kỳ báo cáo" className="mb-4"><form onSubmit={load} className="space-y-3" noValidate><p className="muted">Chọn khoảng ngày rồi tải báo cáo. Chỉ xuất dữ liệu của kỳ đã tải thành công; công nợ hiện tại không giới hạn trong kỳ.</p>
      <div className="flex gap-2 flex-wrap">{[{n:'Hôm nay',days:1},{n:'7 ngày qua',days:7},{n:'30 ngày qua',days:30}].map(p=><button type="button" key={p.days} className="btn-soft" onClick={()=>{setDraft(presetRange(p.days));setError('');}}>{p.n}</button>)}</div>
      <div className="grid md:grid-cols-[1fr_1fr_auto] items-end gap-3"><label className="block"><span className="field-label">Từ ngày</span><input aria-label="Từ ngày" type="date" className="field" value={draft.start} onChange={e=>{setDraft(v=>({...v,start:e.target.value}));setError('');}}/></label><label className="block"><span className="field-label">Đến ngày</span><input aria-label="Đến ngày" type="date" className="field" value={draft.end} onChange={e=>{setDraft(v=>({...v,end:e.target.value}));setError('');}}/></label><button type="submit" className="btn-primary" data-testid="report-load" data-required-permission={PERMISSION} disabled={!!validation||!actions.can(PERMISSION)||query.isFetching}><RefreshCw size={16}/>Xem báo cáo</button></div>
      <p className="text-xs text-slate-500">Bao gồm cả ngày đầu và ngày cuối; tối đa 92 ngày. Công nợ là giá trị hiện tại của toàn cơ sở.</p>
      {validation&&<p role="alert" className="text-sm text-rose-700">{validation}</p>}
    </form></Panel>
    {error&&<p role="alert" className="text-sm text-rose-700 mb-3">{error}</p>}
    {!allowed?<p role="status">Chưa có quyền đọc báo cáo.</p>:!matches?<p role="status" className="panel p-4">Khoảng thời gian đã thay đổi. Chọn Xem báo cáo để tải số liệu mới.</p>:query.isFetching||query.isPending?<p role="status" className="panel p-4">Đang tải báo cáo từ S6...</p>:query.isError?<p role="alert" className="panel p-4 text-rose-700">{billingError(query.error)}</p>:data?<><p data-testid="report-period" data-from={data.from} data-to={data.to} className="text-xs text-slate-500 mb-3">Kỳ {applied.start} – {applied.end} · Tải lúc {new Date(query.dataUpdatedAt).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})}</p><ReportBody report={data}/></>:null}
  </>;
}
export function FinancialReportsPage(){const {session}=useAuth();return session.status==='authenticated'?<Workspace key={session.account.accountId} accountId={session.account.accountId}/>:null;}
