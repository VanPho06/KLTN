import {useRef,useState} from 'react';
import axios from 'axios';
import {useActionAccess} from '../lib/action-access';
import {authenticatedGateway} from '../lib/auth.api';
import {Panel} from './UI';
import type {Visit} from '../features/reception-api';
const PERMISSION='vis.visit.cancel';
type Request={operationId:string;expectedVersion:number;reason:string};
type Result={visitId:string;status:'CANCELLED';version:number;cancelledAt:string;reason:string;replayed:boolean;cleanupPending:boolean};
const errorMessage=(e:unknown)=>axios.isAxiosError(e)?e.response?.data?.error?.message??'Không xác minh được kết quả hủy.':e instanceof Error?e.message:'Không xác minh được kết quả hủy.';
export function VisitCancellationPanel({visit,disabled,onRefresh}:{visit:Visit;disabled:boolean;onRefresh:()=>Promise<void>}){
 const access=useActionAccess(),lock=useRef(false),[open,setOpen]=useState(false),[reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false),[pending,setPending]=useState<Request|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[result,setResult]=useState<Result|null>(null);
 const eligible=['CHECKED_IN','WAITING'].includes(visit.status),allowed=access.can(PERMISSION),valid=reason.trim().length>=3&&reason.trim().length<=500&&!/[\x00-\x1f\x7f]/.test(reason);
 const submit=async()=>{
  if(lock.current||!access.canNow(PERMISSION)||disabled&&!pending||!pending&&(!eligible||!valid||!confirmed))return;
  lock.current=true;setBusy(true);setError('');const request=pending??{operationId:crypto.randomUUID().replace(/-/g,''),expectedVersion:visit.version,reason:reason.trim()};setPending(request);
  try{
   const r=(await authenticatedGateway.post<{data:Result}>(`/access/reception/visits/${encodeURIComponent(visit.id)}/cancel`,request)).data.data;
   if(!r||r.visitId!==visit.id||r.status!=='CANCELLED'||r.version!==request.expectedVersion+1||r.reason!==request.reason||typeof r.cleanupPending!=='boolean'||!Number.isFinite(Date.parse(r.cancelledAt)))throw Error('Phản hồi hủy lượt không hợp lệ.');
   setResult(r);setPending(r.cleanupPending?request:null);setOpen(false);await onRefresh();
  }catch(e){
   const status=axios.isAxiosError(e)?e.response?.status:undefined;
   if(status===400||status===403||status===404||status===409){setPending(null);setConfirmed(false);setError(errorMessage(e));await onRefresh();}
   else setError(errorMessage(e)+' Thử lại cùng yêu cầu; không tạo thao tác hủy khác.');
  }finally{lock.current=false;setBusy(false);}
 };
 if(visit.status==='CANCELLED'||result)return <Panel title="Lượt khám đã hủy"><div className="space-y-2"><p role="status" className="font-semibold text-rose-700">Đã hủy lượt khám · {visit.visitCode}</p><p className="text-sm break-words">Lý do: {result?.reason??visit.cancelReason??'—'}</p><p className="text-sm">Thời điểm: {result?.cancelledAt||visit.cancelledAt?new Date((result?.cancelledAt??visit.cancelledAt)!).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):'—'}</p><p className="text-xs text-slate-600">Giữ nguyên lịch hẹn và số đã cấp; không gọi lại hoặc tiếp tục khám.</p>{pending&&<><p className="text-amber-800 text-sm">Đã hủy tại S2, đang chờ xác nhận khóa liên phân hệ. Không sửa database thủ công.</p><button type="button" className="btn-soft" disabled={busy||!allowed} onClick={()=>void submit()}>Kiểm tra lại cùng yêu cầu</button></>}{error&&<p role="alert" className="text-sm text-rose-700">{error}</p>}</div></Panel>;
 if(!allowed&&!pending)return null;
 if(!eligible&&!pending&&!error)return null;
 return <Panel title="Hủy lượt khám"><div className="space-y-3"><p className="text-sm">Chỉ áp dụng khi chưa bắt đầu khám và chưa phát sinh dữ liệu điều dưỡng, CLS, thuốc, tài chính hoặc hành trình AI.</p>{!open&&!pending?<button type="button" className="btn-outline text-rose-700" disabled={disabled||!eligible||!allowed} onClick={()=>{setOpen(true);setError('');}}>Hủy lượt khám</button>:<><label className="block text-sm">Lý do hủy (3–500 ký tự)<textarea className="field mt-1 min-h-20" value={reason} maxLength={500} disabled={busy||!!pending} onChange={e=>{setReason(e.target.value);setConfirmed(false);}}/></label><label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy||!!pending} onChange={e=>setConfirmed(e.target.checked)}/> Tôi xác nhận bệnh nhân không tiếp tục khám. Lịch hẹn đã tiếp nhận và slot được giữ nguyên.</label><div className="flex flex-wrap gap-2"><button type="button" className="btn-primary bg-rose-700" disabled={busy||!allowed||!pending&&(disabled||!eligible||!valid||!confirmed)} onClick={()=>void submit()}>{busy?'Đang đối chiếu liên phân hệ…':pending?'Thử lại cùng yêu cầu':'Xác nhận hủy lượt khám'}</button>{!pending&&<button type="button" className="btn-ghost" disabled={busy} onClick={()=>{setOpen(false);setReason('');setConfirmed(false);setError('');}}>Quay lại</button>}</div>{pending&&<p className="text-xs text-amber-800">Chưa xác minh được kết quả: giữ nguyên yêu cầu. Nếu rời trang, tải lại trạng thái lượt khám trước khi thử lại.</p>}</>}{error&&<p role="alert" className="text-sm text-rose-700 break-words">{error}</p>}</div></Panel>;
}
