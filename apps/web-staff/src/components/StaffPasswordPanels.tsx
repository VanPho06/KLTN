import {useId,useState,type FormEvent} from 'react';
import {Eye,EyeOff} from 'lucide-react';
import {useQuery} from '@tanstack/react-query';
import {authenticatedGateway,completeRequiredPasswordChange,changeOwnPassword,type Credentials} from '../lib/auth.api';
import {useStaffAccess} from '../lib/staff-access';
import {useAuth} from '../lib/AuthContext';
import {getStaffApiErrorMessage} from '../features/staff-api';
import {Modal} from './UI';
import {Brand} from './Brand';
type State={staffId:string;expectedTokenVersion:number;editable:boolean;mustChangePassword:boolean;temporaryPasswordExpiresAt:string|null;passwordResetAt:string|null;passwordChangedAt:string|null;history:{id:string;action:string;occurredAt:string;actorId:string;reason:string}[]};
type ResetResult={staffId:string;temporaryPassword:string;expiresAt:string;mustChangePassword:boolean};
const date=(v:string|null)=>v?new Date(v).toLocaleString('vi-VN'):'—';
const valid=(s:string)=>[...s].length>=12&&new TextEncoder().encode(s).length<=72&&!s.includes('\u0000');
export function AdminPasswordResetPanel({staffId}:{staffId:string}){
 const access=useStaffAccess(),{session}=useAuth(),accountId=session.status==='authenticated'?session.account.accountId:null;
 const allowed=access.can('iam.staff.update')&&access.can('iam.role.manage')&&access.staffId!==staffId;
 const path='/auth/staff/'+encodeURIComponent(staffId)+'/password-reset';
 const q=useQuery({queryKey:['staff-password-state',accountId,staffId],enabled:allowed,retry:false,gcTime:0,queryFn:async()=> (await authenticatedGateway.get<{data:State}>(path)).data.data});
 const [reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[secret,setSecret]=useState<ResetResult|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState('');
 if(!allowed)return null;
 const reset=async()=>{if(busy||!q.data?.editable||!confirmed||reason.trim().length<3)return;setBusy(true);setError('');setNotice('');try{
  const d=(await authenticatedGateway.post<{data:ResetResult}>(path,{expectedTokenVersion:q.data.expectedTokenVersion,reason:reason.trim(),identityVerified:true})).data.data;
  if(d.staffId!==staffId||!/^\d{12}$/.test(d.temporaryPassword)||d.mustChangePassword!==true)throw Error('INVALID_RESET_RESPONSE');setSecret(d);setReason('');setConfirmed(false);
 }catch(e){setError(getStaffApiErrorMessage(e)+' Nếu mất phản hồi, tải lại trạng thái trước khi thực hiện lại; không thể xem lại mật khẩu đã cấp.');}finally{setBusy(false);void q.refetch();}};
 return <section className="my-4 rounded-xl border border-slate-200 p-4 space-y-3"><h3 className="font-semibold">Đặt lại mật khẩu nhân viên</h3>
 {q.isPending?<p>Đang kiểm tra tài khoản…</p>:q.isError?<p role="alert" className="text-sm text-rose-700">{getStaffApiErrorMessage(q.error)}</p>:q.data?<><p className="text-sm">{q.data.mustChangePassword?'Đang yêu cầu đổi mật khẩu':'Mật khẩu cá nhân'} · Hạn tạm thời: {date(q.data.temporaryPasswordExpiresAt)}</p><p className="text-xs text-slate-500">Lần reset: {date(q.data.passwordResetAt)} · Lần đổi: {date(q.data.passwordChangedAt)}</p>
 {q.data.editable&&!secret?<><p className="text-sm text-slate-600">Tạo 12 chữ số ngẫu nhiên, hết hạn sau 24 giờ. Thu hồi các phiên cũ; không mở khóa tài khoản.</p><label className="block text-sm">Lý do (không nhập mật khẩu vào lý do)<textarea className="field mt-1" value={reason} maxLength={500} onChange={e=>setReason(e.target.value)} disabled={busy}/></label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> Đã xác minh danh tính</label><button type="button" className="btn-primary" disabled={busy||q.isFetching||!confirmed||reason.trim().length<3} onClick={()=>void reset()}>{busy?'Đang đặt lại…':'Đặt lại mật khẩu'}</button></>:!secret?<p className="text-sm text-slate-500">Tài khoản được bảo vệ hoặc chưa đủ điều kiện.</p>:null}
 {q.data.history.length>0&&<details className="text-sm"><summary>Lịch sử gần nhất</summary>{q.data.history.map(h=><div key={h.id} className="border-t py-2">{h.action==='IAM_STAFF_PASSWORD_RESET'?'ADMIN đặt lại':'Nhân viên đổi'} · {date(h.occurredAt)}<p className="text-xs text-slate-500">{h.reason} · Actor: {h.actorId}</p></div>)}</details>}</>:null}
 {secret&&<div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2"><p className="font-medium">Mật khẩu tạm thời — chỉ hiển thị lần này</p><p className="font-mono text-xl tracking-widest select-all">{secret.temporaryPassword}</p><p className="text-xs">Hết hạn: {date(secret.expiresAt)}. Chuyển giao riêng cho nhân viên; không lưu trong tin nhắn công khai.</p><div className="flex flex-wrap gap-2"><button type="button" className="btn-soft" onClick={()=>{if(!navigator.clipboard){setNotice('Không thể sao chép tự động; chọn và sao chép thủ công.');return;}void navigator.clipboard.writeText(secret.temporaryPassword).then(()=>setNotice('Đã sao chép.')).catch(()=>setNotice('Không thể sao chép tự động; chọn và sao chép thủ công.'));}}>Sao chép</button><button type="button" className="btn-primary" onClick={()=>{setSecret(null);setNotice('');}}>Đã chuyển giao / Đóng</button></div>{notice&&<p role="status" className="text-xs">{notice}</p>}</div>}
 {error&&<p role="alert" className="text-sm text-rose-700">{error}</p>}</section>;
}
function PasswordField({label,value,onChange,disabled,autoComplete}:{label:string;value:string;onChange:(value:string)=>void;disabled:boolean;autoComplete:'current-password'|'new-password'}){
 const id=useId(),[visible,setVisible]=useState(false);
 return <div className="space-y-1">
  <label htmlFor={id} className="block text-sm">{label}</label>
  <div className="relative">
   <input id={id} className="field pr-12" style={{paddingRight:'3rem'}} type={visible?'text':'password'} autoComplete={autoComplete} value={value} onChange={e=>onChange(e.target.value)} disabled={disabled} required/>
   <button type="button" className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-lg text-slate-500 hover:text-teal-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-teal-600 disabled:opacity-50" disabled={disabled} aria-label={`${visible?'Ẩn':'Hiện'} ${label.toLowerCase()}`} aria-controls={id} onClick={()=>setVisible(v=>!v)}>{visible?<EyeOff size={18} aria-hidden="true"/>:<Eye size={18} aria-hidden="true"/>}</button>
  </div>
 </div>;
}
function ChangeForm({forced,onSubmit,onCancel}:{forced:boolean;onSubmit:(current:string,next:string)=>Promise<void>;onCancel:()=>void}){
 const [current,setCurrent]=useState(''),[next,setNext]=useState(''),[confirm,setConfirm]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const submit=async(e:FormEvent)=>{e.preventDefault();if(busy||!current||!valid(next)||next!==confirm||current===next)return;setBusy(true);setError('');try{await onSubmit(current,next);setCurrent('');setNext('');setConfirm('');}catch(e){setError(getStaffApiErrorMessage(e));}finally{setBusy(false);}};
 return <form onSubmit={submit} className="space-y-4"><p className="text-sm text-slate-600">{forced?'Nhập lại mật khẩu tạm thời 12 chữ số và thiết lập mật khẩu mới trước khi sử dụng SHMS.':'Xác minh mật khẩu hiện tại. Các phiên đăng nhập sẽ được thu hồi sau khi đổi.'}</p><PasswordField label={forced?'Mật khẩu tạm thời':'Mật khẩu hiện tại'} value={current} onChange={setCurrent} disabled={busy} autoComplete="current-password"/><PasswordField label="Mật khẩu mới" value={next} onChange={setNext} disabled={busy} autoComplete="new-password"/><PasswordField label="Xác nhận mật khẩu mới" value={confirm} onChange={setConfirm} disabled={busy} autoComplete="new-password"/><p className="text-xs text-slate-500">Ít nhất 12 ký tự, tối đa 72 byte UTF-8, khác mật khẩu cũ.</p>{error&&<p role="alert" className="text-sm text-rose-700">{error}</p>}<div className="flex justify-end gap-2"><button type="button" className="btn-ghost" disabled={busy} onClick={onCancel}>Hủy</button><button type="submit" className="btn-primary" disabled={busy||!current||!valid(next)||next!==confirm||current===next}>{busy?'Đang lưu…':'Đổi mật khẩu'}</button></div></form>;
}
export function RequiredPasswordChange({identifier,onCancel,onDone}:{identifier:Credentials['identifier'];onCancel:()=>void;onDone:()=>void}){
 return <main className="min-h-screen bg-mist grid place-items-center p-4"><section className="panel w-full max-w-lg p-6 space-y-5"><Brand/><h1 className="text-xl font-bold">Bắt buộc đổi mật khẩu</h1><ChangeForm forced onCancel={onCancel} onSubmit={async(c,n)=>{await completeRequiredPasswordChange(identifier,c,n);onDone();}}/></section></main>;
}
export function OwnPasswordChange({onClose}:{onClose:()=>void}){
 return <Modal open onClose={onClose} title="Đổi mật khẩu cá nhân" size="lg"><ChangeForm forced={false} onCancel={onClose} onSubmit={async(c,n)=>{await changeOwnPassword(c,n);onClose();}}/></Modal>;
}
