import {useState} from 'react';
import {Lock,Unlock} from 'lucide-react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {authenticatedGateway} from '../lib/auth.api';
import {useAuth} from '../lib/AuthContext';
import {useStaffAccess} from '../lib/staff-access';
import {getStaffApiErrorMessage} from '../features/staff-api';
type Action='lock'|'unlock';
type LockState={staffId:string;accountStatus:string;expectedTokenVersion:number;lockedUntil:string|null;mustChangePassword:boolean;canLock:boolean;canUnlock:boolean;history:{id:string;action:string;occurredAt:string;actorId:string;reason:string}[]};
const labels:Record<string,string>={ACTIVE:'Hoạt động',LOCKED:'Đã khóa',PENDING:'Chờ kích hoạt',DISABLED:'Ngừng sử dụng'};
const date=(value:string)=>new Date(value).toLocaleString('vi-VN');
export function StaffAccountLockPanel({staffId}:{staffId:string}){
  const access=useStaffAccess(),{session}=useAuth(),qc=useQueryClient();
  const accountId=session.status==='authenticated'?session.account.accountId:null;
  const allowed=access.can('iam.staff.read')&&(access.can('iam.staff.lock')||access.can('iam.staff.unlock'));
  const base='/auth/staff/'+encodeURIComponent(staffId);
  const q=useQuery({queryKey:['staff-account-lock',accountId,staffId],enabled:allowed,retry:false,gcTime:0,queryFn:async()=> (await authenticatedGateway.get<{data:LockState}>(base+'/account-lock')).data.data});
  const [action,setAction]=useState<Action|null>(null),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  if(!allowed)return null;
  const canLock=q.data?.canLock===true&&access.can('iam.staff.lock')&&access.staffId!==staffId;
  const canUnlock=q.data?.canUnlock===true&&access.can('iam.staff.unlock')&&access.staffId!==staffId;
  const reasonOk=reason.trim().length>=3&&reason.trim().length<=500&&!/[\u0000-\u001f\u007f]/u.test(reason);
  const submit=async()=>{
    if(!action||busy||q.isFetching||!q.data||!reasonOk||(action==='lock'?!canLock:!canUnlock))return;
    setBusy(true);setError('');setNotice('');
    try{
      await authenticatedGateway.post(base+'/'+action,{expectedTokenVersion:q.data.expectedTokenVersion,reason:reason.trim()});
      setNotice(action==='lock'?'Đã khóa tài khoản và thu hồi phiên đăng nhập.':'Đã mở khóa tài khoản. Nhân viên có thể đăng nhập lại nếu đủ điều kiện.');
      setAction(null);setReason('');
    }catch(e){setError(getStaffApiErrorMessage(e)+' Hãy kiểm tra trạng thái trước khi thử lại.');setAction(null);}
    finally{
      await Promise.allSettled([q.refetch(),qc.invalidateQueries({queryKey:['staff-accounts']}),qc.invalidateQueries({queryKey:['staff-detail',staffId]}),qc.invalidateQueries({queryKey:['staff-password-state',accountId,staffId]})]);
      setBusy(false);
    }
  };
  return <section className="my-4 rounded-xl border border-slate-200 p-4 space-y-3">
    <h3 className="font-semibold">Quyền đăng nhập tài khoản</h3>
    <p className="text-sm text-slate-600">Chỉ quản lý quyền đăng nhập. Không thay đổi mật khẩu, phân quyền, trạng thái làm việc hoặc dữ liệu nghiệp vụ.</p>
    {q.isPending?<p>Đang kiểm tra tài khoản…</p>:q.isError?<div role="alert" className="text-sm text-rose-700">{getStaffApiErrorMessage(q.error)} <button type="button" className="btn-soft" onClick={()=>void q.refetch()}>Tải lại</button></div>:q.data?<>
      <p className="text-sm">Trạng thái: <strong>{labels[q.data.accountStatus]??q.data.accountStatus}</strong></p>
      {q.data.lockedUntil&&Date.parse(q.data.lockedUntil)>Date.now()&&<p className="text-xs text-amber-700">Khóa đăng nhập tự động đến {date(q.data.lockedUntil)}. Mở khóa quản trị không xóa thời hạn này.</p>}
      {q.data.mustChangePassword&&<p className="text-xs text-slate-600">Tài khoản vẫn phải đổi mật khẩu tạm thời sau khi đủ điều kiện đăng nhập.</p>}
      {!action?<div className="flex flex-wrap gap-2">
        {canLock&&<button type="button" className="btn-soft text-rose-700" disabled={busy||q.isFetching} onClick={()=>{setAction('lock');setReason('');setError('');setNotice('');}}><Lock size={16}/> Khóa tài khoản</button>}
        {canUnlock&&<button type="button" className="btn-primary" disabled={busy||q.isFetching} onClick={()=>{setAction('unlock');setReason('');setError('');setNotice('');}}><Unlock size={16}/> Mở khóa tài khoản</button>}
        {!canLock&&!canUnlock&&<p className="text-xs text-slate-500">Tài khoản được bảo vệ hoặc trạng thái không cho phép thao tác.</p>}
      </div>:<div className="rounded-lg border border-slate-200 p-3 space-y-3">
        <p className="font-medium">Xác nhận {action==='lock'?'khóa':'mở khóa'} tài khoản</p>
        <p className="text-sm">{action==='lock'?'Nhân viên không thể đăng nhập mới; các phiên hiện tại bị thu hồi.':'Nhân viên có thể đăng nhập lại bằng mật khẩu hiện tại nếu không còn điều kiện chặn khác.'}</p>
        <label className="block text-sm">Lý do (3–500 ký tự)<textarea className="field mt-1" value={reason} maxLength={500} disabled={busy} onChange={e=>setReason(e.target.value)}/></label>
        <div className="flex flex-wrap justify-end gap-2"><button type="button" className="btn-ghost" disabled={busy} onClick={()=>{setAction(null);setReason('');}}>Hủy</button><button type="button" className="btn-primary" disabled={busy||q.isFetching||!reasonOk||(action==='lock'?!canLock:!canUnlock)} onClick={()=>void submit()}>{busy?'Đang xử lý…':'Xác nhận'}</button></div>
      </div>}
      {q.data.history.length>0&&<details className="text-sm"><summary>Lịch sử khóa / mở khóa</summary>{q.data.history.map(h=><div key={h.id} className="border-t py-2">{h.action==='IAM_STAFF_ACCOUNT_LOCKED'?'Khóa tài khoản':'Mở khóa tài khoản'} · {date(h.occurredAt)}<p className="text-xs text-slate-500">{h.reason} · Actor: {h.actorId}</p></div>)}</details>}
    </>:null}
    {error&&<p role="alert" className="text-sm text-rose-700">{error}</p>}{notice&&<p role="status" className="text-sm text-emerald-700">{notice}</p>}
  </section>;
}
