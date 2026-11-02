import { useQuery } from '@tanstack/react-query';
import { Activity, ShieldAlert } from 'lucide-react';
import { Panel } from '../components/UI';
import { nursingApi, VITALS } from '../features/nursing-api';
import { clinicalError } from '../features/clinical-api';
export function NursingIntakeReview({visitId}:{visitId:string}){
  const q=useQuery({queryKey:['s3',visitId,'nursing-review'],queryFn:()=>nursingApi.review(visitId),retry:false});
  const intake=q.data;
  return <Panel title="Tiếp nhận điều dưỡng trước khám" icon={<Activity size={18}/>}>
    {q.isLoading&&<p className="text-sm text-slate-500">Đang tải dữ liệu điều dưỡng...</p>}
    {q.error&&<p role="alert" className="text-sm text-amber-700">{clinicalError(q.error)} (cần quyền <code>cln.nursing.review</code> cho bác sĩ).</p>}
    {!q.isLoading&&!q.error&&!intake&&<p className="text-sm text-slate-500">Chưa có dữ liệu tiếp nhận điều dưỡng. Bác sĩ có thể tiếp tục khám theo nghiệp vụ hiện có.</p>}
    {intake&&<div className="space-y-3 text-sm">
      <div className="flex flex-wrap gap-2 items-center"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${intake.status==='COMPLETED'?'bg-emerald-100 text-emerald-800':'bg-amber-100 text-amber-800'}`}>{intake.status==='COMPLETED'?'Điều dưỡng đã hoàn tất':'Điều dưỡng chưa hoàn tất'}</span>
        <span className="text-slate-500 text-xs">Lần cập nhật: {new Date(intake.updatedAt).toLocaleString('vi-VN')}</span></div>
      <div className="grid md:grid-cols-2 gap-3">
        <div><div className="text-xs text-slate-500">Lý do khám / triệu chứng ban đầu</div><div className="whitespace-pre-wrap">{intake.content.chiefComplaint||'—'}</div></div>
        <div><div className="text-xs text-slate-500">Tiền sử sơ bộ</div><div className="whitespace-pre-wrap">{intake.content.medicalHistory||'—'}</div></div>
        <div><div className="text-xs text-slate-500">Ghi chú điều dưỡng</div><div className="whitespace-pre-wrap">{intake.content.notes||'—'}</div></div>
        <div><div className="text-xs text-amber-700 flex gap-1"><ShieldAlert size={14}/>Cần bác sĩ xác minh</div><div className="whitespace-pre-wrap">{intake.content.warningNotes||'—'}</div></div>
      </div>
      <div className="border-t pt-3 grid grid-cols-2 sm:grid-cols-4 gap-3">{VITALS.filter(x=>intake.content.vitals[x.key]!==null).map(x=><div key={x.key} className="bg-slate-50 rounded-lg p-2"><div className="text-xs text-slate-500">{x.label}</div><div className="font-semibold">{intake.content.vitals[x.key]} <span className="text-xs font-normal">{x.unit}</span></div></div>)}</div>
      <p className="text-xs text-slate-500">Dữ liệu do điều dưỡng ghi nhận; bác sĩ cần đối chiếu trước khi sử dụng để ra quyết định lâm sàng. Phiếu này không thay thế phiếu khám đã ký.</p>
    </div>}
  </Panel>;
}
