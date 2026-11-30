import { useActionAccess } from '../lib/action-access';
import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, CheckCircle2, ClipboardList, HeartPulse, RefreshCw, Search, ShieldAlert } from 'lucide-react';
import { PageHead, Panel, Field, Badge } from '../components/UI';
import { getReceptionVisits } from '../features/reception-api';
import { nursingApi, emptyNursingContent, VITALS, nursingError, type NursingContent, type VitalKey } from '../features/nursing-api';
const oid=/^[0-9a-f]{24}$/i;
function todayVN(){const date=new Date();return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);}
const readable=(s:string|null|undefined)=>s?new Date(s).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):'—';
export function NursingPage(){
  const actionAccess = useActionAccess();
  const qc=useQueryClient();
  const [date,setDate]=useState(todayVN);
  const [search,setSearch]=useState('');
  const [visitId,setVisitId]=useState(()=>new URLSearchParams(window.location.search).get('visitId')??'');
  const [manualId,setManualId]=useState('');
  const [content,setContent]=useState<NursingContent>(emptyNursingContent);
  const [dirty,setDirty]=useState(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const visits=useQuery({queryKey:['nursing','visits',date],queryFn:()=>getReceptionVisits(date),retry:false});
  const intake=useQuery({queryKey:['nursing',visitId,'intake'],queryFn:()=>nursingApi.read(visitId),enabled:oid.test(visitId),retry:false});
  useEffect(()=>{setContent(intake.data?.intake?.content??emptyNursingContent());setDirty(false);},[visitId,intake.data?.intake?.version]);
  const list=useMemo(()=>(visits.data??[]).filter(v=>['WAITING','IN_EXAMINATION'].includes(v.status)&&
    [v.visitCode,v.patientSnapshot.fullName,v.patientSnapshot.patientCode].join(' ').toLowerCase().includes(search.toLowerCase())),[search,visits.data]);
  const setVisit=(id:string)=>{if(id!==visitId&&dirty&&!window.confirm('Phiếu đang có thay đổi chưa lưu. Bạn muốn chuyển lượt khám?'))return;setVisitId(id);setMessage('');setError('');const u=new URL(window.location.href);if(id)u.searchParams.set('visitId',id);else u.searchParams.delete('visitId');window.history.replaceState({},'',u.pathname+u.search);};
  const patch=(part:Partial<NursingContent>)=>{setContent(prev=>({...prev,...part}));setDirty(true);};
  const vital=(key:VitalKey,raw:string)=>{const v=raw.trim()===''?null:Number(raw);patch({vitals:{...content.vitals,[key]:v},measuredAt:v===null&&Object.entries(content.vitals).every(([k,n])=>k===key||n===null)?null:new Date().toISOString()});};
  const completed=intake.data?.intake?.status==='COMPLETED';
  const canWrite=actionAccess.can("cln.nursing.write")&&!!intake.data&&!completed&&intake.data.visit.status==='WAITING';
  const save=async(state:'IN_PROGRESS'|'COMPLETED')=>{
    if(!actionAccess.canNow("cln.nursing.write")||!canWrite||busy)return;
    setError('');setMessage('');setBusy(true);
    try{await nursingApi.save(visitId,intake.data?.intake?.version??0,state,content,crypto.randomUUID());await qc.invalidateQueries({queryKey:['nursing',visitId,'intake']});
      setMessage(state==='COMPLETED'?'Đã hoàn tất tiếp nhận điều dưỡng. Bác sĩ có thể xem kết quả.':'Đã lưu thông tin tiếp nhận điều dưỡng.');}
    catch(e){setError(nursingError(e));}
    finally{setBusy(false);}
  };
  return <>
    <PageHead title="Tiếp nhận điều dưỡng" desc="Chuẩn bị trước khám: ghi triệu chứng, tiền sử sơ bộ, sinh hiệu và thông tin cảnh báo. Không có quyền chẩn đoán, kê đơn hoặc ký bệnh án."
      actions={<button className="btn-soft" onClick={()=>void qc.invalidateQueries({queryKey:['nursing']})}><RefreshCw size={16}/>Tải lại</button>}/>
    <div className="grid xl:grid-cols-[310px_minmax(0,1fr)] gap-5 items-start">
      <Panel title="Lượt khám cần tiếp nhận" icon={<ClipboardList size={18}/>}>
        <Field label="Ngày khám"><input type="date" className="field" value={date} onChange={e=>setDate(e.target.value)}/></Field>
        <div className="relative mt-3"><Search size={16} className="absolute top-3 left-3 text-slate-400"/><input className="field !pl-9" placeholder="Tìm bệnh nhân hoặc mã lượt" value={search} onChange={e=>setSearch(e.target.value)}/></div>
        {visits.isLoading&&<p className="text-sm text-slate-500 py-3">Đang tải danh sách...</p>}
        {visits.error&&<div className="text-xs text-amber-800 bg-amber-50 rounded-lg p-3 mt-3">Danh sách S2 yêu cầu quyền <code>vis.visit.read</code>. Nếu tài khoản điều dưỡng chưa có quyền này, có thể nhập Visit ID bên dưới. Không sử dụng tài khoản bác sĩ để thay thế.</div>}
        <div className="space-y-2 max-h-[420px] overflow-y-auto mt-3">{list.map(v=><button type="button" key={v.id} onClick={()=>setVisit(v.id)} className={`block w-full text-left rounded-xl border p-3 ${visitId===v.id?'border-blue-500 bg-blue-50':'border-slate-200 hover:bg-slate-50'}`}>
          <div className="text-sm font-semibold">{v.patientSnapshot.fullName}</div><div className="text-xs text-slate-500 mt-1">{v.visitCode} · {v.patientSnapshot.patientCode}</div><div className="mt-2"><Badge>{v.status}</Badge></div>
        </button>)}</div>
        {!visits.isLoading&&!visits.error&&list.length===0&&<p className="text-sm text-slate-500 py-3">Không có lượt phù hợp.</p>}
        <div className="border-t mt-4 pt-4"><Field label="Mở bằng Visit ID"><input className="field" placeholder="ObjectId gồm 24 ký tự" value={manualId} onChange={e=>setManualId(e.target.value.trim())}/></Field><button type="button" className="btn-soft mt-2" disabled={!oid.test(manualId)} onClick={()=>setVisit(manualId)}>Mở lượt khám</button></div>
      </Panel>
      <div className="space-y-4 min-w-0">
        {!visitId&&<Panel><p className="text-sm text-slate-500">Chọn một bệnh nhân cần tiếp nhận trước khám. Điều dưỡng có thể ghi sinh hiệu ngay từ trạng thái WAITING.</p></Panel>}
        {visitId&&intake.isLoading&&<Panel><p className="text-sm">Đang xác thực quyền điều dưỡng và tải lượt khám...</p></Panel>}
        {visitId&&intake.error&&<Panel><p role="alert" className="text-sm text-rose-700">{nursingError(intake.error)}. Cần tài khoản NURSE đang hoạt động, quyền <code>cln.nursing.read</code> và cơ sở phù hợp.</p></Panel>}
        {intake.data&&<>
          <div className="rounded-2xl bg-gradient-to-r from-[#16365e] to-[#246c87] p-5 text-white">
            <div className="flex gap-3 justify-between flex-wrap"><div><div className="text-xs text-blue-100">{intake.data.visit.visitCode}</div><h2 className="font-bold text-xl mt-1">{intake.data.visit.patientSnapshot.fullName}</h2><div className="text-xs text-blue-100 mt-2">{intake.data.visit.patientSnapshot.patientCode} · {intake.data.visit.serviceDate}</div></div>
            <div className="text-right"><div className="text-xs">Visit: {intake.data.visit.status}</div><div className="mt-2 font-semibold">Tiếp nhận: {completed?'Đã hoàn tất':intake.data.intake?'Đang thực hiện':'Chưa ghi'}</div></div></div>
          </div>
          {completed&&<div className="border border-emerald-200 bg-emerald-50 rounded-xl p-3 text-sm text-emerald-800 flex items-center gap-2"><CheckCircle2 size={18}/> Đã hoàn tất lúc {readable(intake.data.intake?.completedAt)}. Dữ liệu được khóa để tránh ghi đè.</div>}
          <fieldset disabled={!canWrite||busy} className="space-y-4 disabled:opacity-80">
            <Panel title="Đánh giá ban đầu" icon={<ClipboardList size={18}/>}> <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Lý do khám / triệu chứng chính"><textarea className="textarea" maxLength={1000} value={content.chiefComplaint} onChange={e=>patch({chiefComplaint:e.target.value})}/></Field>
              <Field label="Tiền sử sơ bộ do bệnh nhân cung cấp"><textarea className="textarea" maxLength={2000} value={content.medicalHistory} onChange={e=>patch({medicalHistory:e.target.value})}/></Field>
              <Field label="Ghi chú điều dưỡng"><textarea className="textarea" maxLength={2000} value={content.notes} onChange={e=>patch({notes:e.target.value})}/></Field>
              <Field label="Thông tin cần bác sĩ xác minh"><textarea className="textarea" maxLength={1000} value={content.warningNotes} onChange={e=>patch({warningNotes:e.target.value})}/></Field>
            </div><p className="text-xs text-amber-700 mt-3 flex gap-1"><ShieldAlert size={16}/> Thông tin cần xác minh không phải chẩn đoán hay cảnh báo y khoa đã được bác sĩ xác thực.</p></Panel>
            <Panel title="Dấu hiệu sinh tồn" icon={<HeartPulse size={18}/>}> <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {VITALS.map(item=><Field key={item.key} label={`${item.label} (${item.unit})`}><input className="field" type="number" step="any" min={item.min} max={item.max} value={content.vitals[item.key]??''} placeholder="Chưa đo" onChange={e=>vital(item.key,e.target.value)}/></Field>)}
            </div><div className="text-xs text-slate-500 mt-3 flex items-center gap-2"><Activity size={15}/> Thời gian đo: {readable(content.measuredAt)}. Các giá trị nằm ngoài giới hạn kỹ thuật bị từ chối ở Backend.</div></Panel>
          </fieldset>
          {error&&<div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-sm text-rose-700">{error}</div>}
          {message&&<div role="status" className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-sm text-emerald-700">{message}</div>}
          <div className="flex justify-end gap-2 flex-wrap">
            <button type="button" className="btn-soft" disabled={(!canWrite||!dirty||busy) || !actionAccess.can("cln.nursing.write")} onClick={actionAccess.protect("cln.nursing.write", ()=>void save('IN_PROGRESS'))} data-required-permission={String(("cln.nursing.write"))}>{busy?'Đang lưu...':'Lưu bản nháp'}</button>
            <button type="button" className="btn-primary" disabled={(!canWrite||busy) || !actionAccess.can("cln.nursing.write")} onClick={actionAccess.protect("cln.nursing.write", ()=>{if(window.confirm('Xác nhận hoàn tất? Phiếu sẽ bị khóa sau thao tác này.'))void save('COMPLETED');})} data-required-permission={String(("cln.nursing.write"))}><CheckCircle2 size={16}/>Hoàn tất tiếp nhận</button>
          </div>
        </>}
      </div>
    </div>
  </>;
}
