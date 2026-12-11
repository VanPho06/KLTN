import {useState} from 'react';
import {useDisplayReferences,displayPatient,displayVisit} from '../../features/readable-references';
import {useQuery} from '@tanstack/react-query';
import {Panel,Field,Badge} from '../UI';
import {useActionAccess} from '../../lib/action-access';
import {billingApi,billingError} from '../../features/billing-api';
const labels:Record<string,string>={WAITING_REFUND:'Chờ hoàn tiền',RECONCILIATION_REQUIRED:'Cần đối soát / thử lại',COMPLETED:'Đã xử lý tài chính'};
const money=(n:number)=>n.toLocaleString('vi-VN')+' đ';
export function DiagnosticCancellationQueue({account,onInvoice}:{account:string;onInvoice:(id:string)=>void}){
 const access=useActionAccess(),[page,setPage]=useState(1),[status,setStatus]=useState('WAITING_REFUND');
 const q=useQuery({queryKey:['billing',account,'diagnostic-cancellations',page,status],queryFn:({signal})=>billingApi.diagnosticCancellations(page,status,signal),enabled:access.can('bil.invoice.read'),retry:false,refetchInterval:10000});
 const refs=useDisplayReferences('visits',(q.data?.items??[]).map(r=>r.visitId));
 if(!access.can('bil.invoice.read'))return null;
 return <Panel title="CLS hủy / hoàn tiền" action={<button className="btn-soft" type="button" onClick={()=>void q.refetch()}>Tải lại</button>}>
 <Field label="Trạng thái tài chính"><select className="field" value={status} onChange={e=>{setStatus(e.target.value);setPage(1);}}><option value="">Tất cả</option>{Object.entries(labels).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></Field>
 {q.isError&&<p role="alert" className="text-rose-700">{billingError(q.error)}</p>}{q.isPending&&<p>Đang tải...</p>}
 {q.data?.items.map(r=><div className="border rounded-xl p-3 my-2" key={r.id}><div className="flex justify-between gap-2"><b>{labels[r.status]??r.status}</b><Badge>{labels[r.status]??r.status}</Badge></div><p className="text-xs break-all">{displayPatient(refs?.visits,r.visitId,r.patientId)} · {displayVisit(refs?.visits,r.visitId,r.patientId)}</p><p>{r.reason}</p><div className="grid sm:grid-cols-3 gap-2 my-3"><div className="work-record-card"><p className="muted">Giá trị điều chỉnh</p><b className="tabular-nums">{money(r.amount)}</b></div><div className="work-record-card"><p className="muted">Phải hoàn</p><b className="tabular-nums">{money(r.requestedAmount)}</b></div><div className="work-record-card"><p className="muted">Đã hoàn</p><b className="tabular-nums">{money(r.refundedAmount)}</b></div></div>{r.lastError&&<p className="text-amber-800 text-xs">{r.lastError}. Liên hệ bác sĩ để đồng bộ lại yêu cầu; không tự thay đổi số tiền.</p>}{r.invoiceId&&<button className="btn-soft" type="button" onClick={()=>onInvoice(r.invoiceId!)}>Mở hóa đơn / hoàn tiền</button>}</div>)}
 {q.isSuccess&&q.data.items.length===0&&<p>Không có yêu cầu phù hợp.</p>}
 <div className="flex gap-2"><button className="btn-soft" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>Trước</button><span>Trang {page}</span><button className="btn-soft" disabled={!q.data?.hasMore||page>=2000} onClick={()=>setPage(p=>p+1)}>Sau</button></div>
 </Panel>;
}
