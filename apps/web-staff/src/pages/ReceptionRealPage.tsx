import {WorkSteps} from '../components/WorkspaceTools';
import { AppointmentActionModal } from './AppointmentsPage';
import { canModifyAppointment, canMarkAppointmentNoShow, appointmentActionBlocker, type AppointmentLifecycleAction } from '../features/appointment-lifecycle-policy';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import axios from 'axios';
import { CalendarDays, CheckCircle2, ClipboardCheck, Clock3, Printer, Search, Users, RefreshCw } from 'lucide-react';
import { useActionAccess } from '../lib/action-access';
import {VisitCancellationPanel} from '../components/VisitCancellationPanel';
import { useStaffAccess } from '../lib/staff-access';
import { PageHead, Panel } from '../components/UI';
import { SchedulingHierarchyFields, useSchedulingHierarchy, type SchedulingHierarchy } from '../components/SchedulingHierarchyFields';
import { listActiveQueueRooms } from '../features/queue-api';
import { getFacility } from '../features/facility-api';
import { getReceptionAppointments, getReceptionVisits, checkInAppointment, type Visit, type CheckInReceipt } from '../features/reception-api';
import { VisitCompletionPanel } from '../components/VisitCompletionPanel';
import {VisitCompletionEvidencePanel} from '../components/VisitCompletionEvidencePanel';
import type { Appointment } from '../features/appointments-api';
import { readJourneyRequest, saveJourneyRequest } from '../features/journey-request-api';
import { foldSearch, textMatches, dayInZone, queueLink } from '../features/front-desk-display';
const emptyHierarchy:SchedulingHierarchy={departmentId:'',specialtyId:'',practitionerId:''};
const KEY=['s2','reception-workspace'] as const;
const visitLabels:Record<string,string>={CHECKED_IN:'Đã tiếp nhận',WAITING:'Đang chờ khám',IN_EXAMINATION:'Đang khám',CLINICALLY_COMPLETED:'Đã hoàn thành chuyên môn',CLOSED:'Đã kết thúc',CANCELLED:'Đã hủy'};
function message(e:unknown){if(axios.isAxiosError(e))return e.response?.data?.error?.message??`Không thể xử lý yêu cầu (HTTP ${e.response?.status??'—'})`;return e instanceof Error?e.message:'Không thể xử lý yêu cầu';}
function time(value:string,zone:string){return new Intl.DateTimeFormat('vi-VN',{timeZone:zone,hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(value));}
function Metric({label,value,icon}:{label:string;value:number|string;icon:ReactNode}){return <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="flex justify-between items-center text-xs font-semibold text-slate-500">{label}<span className="text-sky-600">{icon}</span></div><div className="mt-2 text-3xl font-extrabold tabular-nums text-slate-800">{value}</div></div>;}
function Highlight({value,query}:{value:string;query:string}){const q=foldSearch(query);if(!q)return <>{value}</>;const normalized=foldSearch(value),i=normalized.indexOf(q);if(i<0||normalized.length!==value.length)return <>{value}</>;return <>{value.slice(0,i)}<mark className="rounded bg-amber-100 text-amber-900">{value.slice(i,i+q.length)}</mark>{value.slice(i+q.length)}</>;}
type Row={key:string;kind:'A';item:Appointment;doctorId:string;specialtyId:string;code:string;at:string;name:string;patientCode:string}|{key:string;kind:'V';item:Visit;doctorId:string;specialtyId:string;code:string;at:string;name:string;patientCode:string};
export function ReceptionRealPage(){
 const access=useActionAccess(), staff=useStaffAccess(), qc=useQueryClient();
 const facility=useQuery({queryKey:['s2','reception','facility'],queryFn:getFacility,retry:false,staleTime:300000});
 const zone=facility.data?.timezone??'Asia/Ho_Chi_Minh';
 const rooms=useQuery({queryKey:['s2','queue','rooms'],queryFn:listActiveQueueRooms,enabled:staff.can('cfg.room.read'),retry:false,staleTime:60000});
 const [date,setDate]=useState(()=>dayInZone(zone)),manualDate=useRef(false);
 useEffect(()=>{if(!manualDate.current&&facility.data?.timezone)setDate(dayInZone(facility.data.timezone));},[facility.data?.timezone]);
 const [tab,setTab]=useState<'A'|'V'|'ALL'>('A'),[search,setSearch]=useState(''),[debounced,setDebounced]=useState('');
 const [hierarchy,setHierarchy]=useState(emptyHierarchy),[selectedKey,setSelectedKey]=useState('');
 const [page,setPage]=useState(1),[receipt,setReceipt]=useState<CheckInReceipt|null>(null),[receiptName,setReceiptName]=useState('');
 const [needs,setNeeds]=useState<string[]>([]),[needSearch,setNeedSearch]=useState(''),[notes,setNotes]=useState('');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const lock=useRef(false),keys=useRef<Record<string,string>>({});
 const [appointmentAction,setAppointmentAction]=useState<{item:Appointment;action:AppointmentLifecycleAction}|null>(null);
 const options=useSchedulingHierarchy();
 const isToday=Boolean(facility.data?.timezone)&&date===dayInZone(zone);
 const appointmentsQ=useQuery({queryKey:[...KEY,'appointments',staff.staffId,date],queryFn:()=>getReceptionAppointments(date),enabled:staff.ready&&Boolean(date),refetchInterval:busy?false:30000,retry:false});
 const visitsQ=useQuery({queryKey:[...KEY,'visits',staff.staffId,date],queryFn:()=>getReceptionVisits(date),enabled:staff.ready&&Boolean(date),refetchInterval:busy?false:30000,retry:false});
 useEffect(()=>{const t=window.setTimeout(()=>setDebounced(search.trim()),350);return()=>window.clearTimeout(t);},[search]);
 // S1 lookup is reused through UI-02's existing appointment search. No full phone is stored in the list.
 const phoneLike=/^[+\d\s.()-]+$/.test(search.trim())&&search.replace(/\D/g,'').length>=2;
 const phoneQ=useQuery({queryKey:[...KEY,'phone',staff.staffId,date,debounced],queryFn:()=>getReceptionAppointments(date,debounced),enabled:staff.ready&&phoneLike&&debounced===search.trim(),retry:false,staleTime:10000});
 const phoneIds=useMemo(()=>new Set(phoneLike&&debounced===search.trim()&&phoneQ.isSuccess?phoneQ.data.map(a=>a.id):[]),[phoneQ.data,phoneQ.isSuccess,phoneLike,debounced,search]);
 const appointments=(appointmentsQ.data??[]).filter(a=>a.status==='CONFIRMED'&&a.mode==='IN_PERSON');
 const visits=visitsQ.data??[];
 const rows:Row[]=[...appointments.map(a=>({key:`A:${a.id}`,kind:'A' as const,item:a,doctorId:a.practitionerId,specialtyId:a.specialtyId,code:a.appointmentCode,at:a.startAt,name:a.patientSnapshot.fullName,patientCode:a.patientSnapshot.patientCode})),...visits.map(v=>({key:`V:${v.id}`,kind:'V' as const,item:v,doctorId:v.assignment.doctorId,specialtyId:v.assignment.specialtyId,code:v.visitCode,at:v.reception.checkedInAt,name:v.patientSnapshot.fullName,patientCode:v.patientSnapshot.patientCode}))];
 const specialtyName=(id:string)=>options.specialties.find(s=>s.id===id)?.name??'Chưa tra được tên chuyên khoa';
 const doctorName=(id:string)=>options.practitioners.find(d=>d.practitionerId===id)?.fullName??'Chưa tra được tên bác sĩ';
 const filtered=rows.filter(r=>{
  const dept=r.kind==='V'?r.item.assignment.departmentId??options.specialties.find(s=>s.id===r.specialtyId)?.departmentId:options.specialties.find(s=>s.id===r.specialtyId)?.departmentId;
  return (tab==='ALL'||r.kind===tab)&&(!hierarchy.departmentId||dept===hierarchy.departmentId)&&(!hierarchy.specialtyId||r.specialtyId===hierarchy.specialtyId)&&(!hierarchy.practitionerId||r.doctorId===hierarchy.practitionerId)&& (textMatches(search,[r.code,r.name,r.patientCode])|| (phoneLike&&phoneIds.has(r.kind==='A'?r.item.id:r.item.appointmentId??'')));
 }).sort((a,b)=>a.at.localeCompare(b.at));
 const selected=filtered.find(r=>r.key===selectedKey);const selectedVisit=selected?.kind==='V'?selected.item:null;
 const journey=useQuery({queryKey:[...KEY,'journey',staff.staffId,selectedVisit?.id],queryFn:async()=>{try{return await readJourneyRequest(selectedVisit!.id);}catch(e){if(axios.isAxiosError(e)&&e.response?.status===404)return null;throw e;}},enabled:Boolean(selectedVisit)&&staff.ready,retry:false});
 useEffect(()=>{setNeeds([]);setNotes('');setNeedSearch('');},[selectedKey,date]);
 const saved=journey.isSuccess?journey.data:null;
 const hasFreshLists=appointmentsQ.isSuccess&&visitsQ.isSuccess&&!appointmentsQ.isError&&!visitsQ.isError;
 const lookupError=options.error;
 function changeFilter(fn:()=>void){if(busy)return;fn();setPage(1);setSelectedKey('');setError('');}
 async function refresh(){await Promise.allSettled([qc.invalidateQueries({queryKey:KEY}),qc.invalidateQueries({queryKey:['s2','queue']})]);}
 async function checkIn(){
  if(lock.current||appointmentAction||!selected||selected.kind!=='A'||!isToday||!hasFreshLists||!access.canNow('apt.appointment.check-in'))return;
  const a=selected.item;if(a.status!=='CONFIRMED'||a.mode!=='IN_PERSON')return;
  lock.current=true;setBusy(true);setError('');setNotice('');
  const fingerprint=`${a.id}:${a.version}`,key=keys.current[fingerprint]??crypto.randomUUID();keys.current[fingerprint]=key;
  try{const result=await checkInAppointment(a.id,a.version,key);setReceipt(result);setReceiptName(result.patientFullNameAtCheckIn??a.patientSnapshot.fullName);setTab('V');setSearch('');setDebounced('');setHierarchy(emptyHierarchy);setPage(1);setSelectedKey(`V:${result.visitId}`);setNotice('Tiếp nhận thành công. Đã tạo lượt khám.');await refresh();}catch(e){setError(message(e));await refresh();}finally{lock.current=false;setBusy(false);}
 }
 async function saveNeeds(){
  if(lock.current||!selectedVisit||!hasFreshLists||!journey.isSuccess||saved||selectedVisit.status!=='WAITING'||!needs.length||needs.length>5||!access.canNow('apt.appointment.check-in'))return;
  lock.current=true;setBusy(true);setError('');setNotice('');try{const r=await saveJourneyRequest(selectedVisit.id,{requestedSpecialtyIds:needs,notes:notes.trim()});qc.setQueryData([...KEY,'journey',staff.staffId,selectedVisit.id],r.data);setNotice('Đã ghi nhận nhu cầu khám đa khoa.');await refresh();}catch(e){setError(message(e));await journey.refetch();}finally{lock.current=false;setBusy(false);}
 }
 const queueHref=receipt?.queue&&receipt.assignment?.roomId?queueLink(receipt.assignment.roomId,receipt.serviceDate??date,receipt.queue.entryId):null;
 const receiptVisit=visits.find(v=>v.id===receipt?.visitId);
 const shown=filtered.slice((page-1)*12,page*12);
 return <div className="space-y-5">
  <PageHead title="Tiếp nhận bệnh nhân" desc="Tìm bệnh nhân, xác nhận đến khám và bàn giao vào hàng đợi." actions={<button type="button" className="btn-soft" disabled={busy} onClick={()=>void refresh()}><RefreshCw size={16}/> Làm mới</button>}/>
  <WorkSteps steps={['Tìm lịch hẹn','Xác nhận tiếp nhận','In phiếu / bàn giao hàng đợi']} current={receipt?2:selected?1:0}/>
  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3"><Metric label="Lịch trực tiếp chờ tiếp nhận" value={appointmentsQ.isSuccess?appointments.length:'—'} icon={<Clock3 size={19}/>}/><Metric label="Lượt đã tiếp nhận" value={visitsQ.isSuccess?visits.length:'—'} icon={<ClipboardCheck size={19}/>}/><Metric label="Đang chờ khám" value={visitsQ.isSuccess?visits.filter(v=>v.status==='WAITING').length:'—'} icon={<Users size={19}/>}/></div>
  <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4"><div className="grid gap-3 lg:grid-cols-[200px_1fr] items-end"><label className="text-sm font-semibold text-slate-600">Ngày khám<input type="date" className="field mt-1" value={date} disabled={busy} onChange={e=>changeFilter(()=>{manualDate.current=true;setDate(e.target.value);setReceipt(null);setNotice('');})}/></label><label className="text-sm font-semibold text-slate-600">Tìm bệnh nhân<div className="relative mt-1"><Search size={17} className="absolute left-3 top-3 text-slate-400"/><input aria-label="Tìm bệnh nhân" className="field !pl-10" value={search} disabled={busy} onChange={e=>changeFilter(()=>setSearch(e.target.value))} placeholder="Mã APT / VIS / BN, họ tên, số điện thoại..."/></div></label></div>
   <fieldset disabled={busy} className="grid gap-3 md:grid-cols-3"><SchedulingHierarchyFields value={hierarchy} options={options} onChange={v=>changeFilter(()=>setHierarchy(v))}/></fieldset>
   <div className="flex flex-wrap gap-2 items-center justify-between"><span className="text-xs text-slate-500">{!isToday?'Không tiếp nhận ngoài ngày hiện tại; có thể xử lý lịch chưa tiếp nhận theo quyền.':'Chỉ tiếp nhận lịch khám trực tiếp đã xác nhận. Tự đồng bộ mỗi 30 giây.'}</span><button type="button" className="btn-ghost" disabled={busy} onClick={()=>changeFilter(()=>{setHierarchy(emptyHierarchy);setSearch('');setTab('A');})}>Đặt lại bộ lọc</button></div>
   {phoneLike&&(debounced!==search.trim()||phoneQ.isFetching)&&<p className="text-xs text-slate-500">Đang tìm số điện thoại qua S1…</p>}{phoneLike&&phoneQ.isError&&<p role="alert" className="text-xs text-amber-700">Không tra cứu được số điện thoại. Kiểm tra bản UI-02 tìm kiếm đa trường. {message(phoneQ.error)}</p>}
  </div>
  {facility.isError&&<p role="alert" className="text-sm text-amber-700">Không đọc được múi giờ cơ sở. Tạm hiển thị theo Việt Nam; khóa check-in để tránh nhầm ngày.</p>}
  {appointmentAction&&<AppointmentActionModal appointment={appointmentAction.item} action={appointmentAction.action} onClose={()=>{setAppointmentAction(null);void refresh();}} onSaved={m=>{setAppointmentAction(null);setSelectedKey('');setNotice(m);void refresh();}}/>}
  {lookupError&&<p role="alert" className="text-sm text-amber-700">{lookupError}</p>}
  {(!hasFreshLists&&(appointmentsQ.isError||visitsQ.isError))&&<p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">Không tải đủ dữ liệu tiếp nhận. {message(appointmentsQ.error??visitsQ.error)}. Hãy làm mới trước khi thao tác.</p>}
  {error&&<p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}{notice&&<p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
  {receipt&&<div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4"><div className="flex items-center gap-2 font-semibold text-emerald-800"><CheckCircle2 size={20}/> Phiếu tiếp nhận đã cấp</div>{receipt.patientProfileChanged&&<p role="status" className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">Lưu ý: Hồ sơ bệnh nhân đã thay đổi từ lúc đặt lịch. Lượt khám và phiếu tiếp nhận dùng thông tin hiện tại; lịch hẹn cũ giữ nguyên snapshot.</p>}<div id="shms-reception-print" className="mt-3 rounded-xl bg-white p-4"><div className="text-center"><div className="text-xs font-semibold tracking-widest text-slate-500">SỐ THỨ TỰ KHÁM</div><div className="mt-1 text-4xl font-extrabold text-emerald-700">{receipt.queue?.displayCode??'Chưa có phiếu'}</div></div><div className="mt-3 grid gap-1 text-sm sm:grid-cols-2"><p>Bệnh nhân: <b>{receiptVisit?.patientSnapshot.fullName??receiptName}</b></p><p>Mã lượt: {receipt.visitCode}</p><p>Chuyên khoa: {receipt.assignment?specialtyName(receipt.assignment.specialtyId):'—'}</p><p>Bác sĩ: {receipt.assignment?doctorName(receipt.assignment.doctorId):'—'}</p><p>Phòng: {receipt.assignment?(rooms.data?.find(r=>r.id===receipt.assignment?.roomId)?.name??receipt.assignment.roomId):'—'}</p><p>Tiếp nhận: {time(receipt.checkedInAt,zone)}</p></div></div><style>{`@media print { body * {visibility:hidden!important} #shms-reception-print,#shms-reception-print *{visibility:visible!important} #shms-reception-print{position:absolute;left:0;top:0;width:100%;margin:0;box-shadow:none} }`}</style><div className="mt-3 flex flex-wrap gap-2"><button type="button" className="btn-outline" onClick={()=>window.print()}><Printer size={16}/> In phiếu</button>{queueHref&&<Link className="btn-primary" to={queueHref}>Xem hàng đợi</Link>}<button type="button" className="btn-ghost" disabled={busy} onClick={()=>{setReceipt(null);setTab('A');setSelectedKey('');setNotice('');setPage(1);}}>Tiếp nhận bệnh nhân tiếp theo</button></div></div>}
  <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px] items-start">
   <Panel title="Danh sách tiếp nhận" icon={<CalendarDays size={18}/> }><div className="workspace-tabs" role="group" aria-label="Trạng thái tiếp nhận">{([['A',`Chờ tiếp nhận (${appointments.length})`],['V',`Đã tiếp nhận (${visits.length})`],['ALL','Tất cả']] as const).map(([k,l])=><button key={k} type="button" disabled={busy} aria-pressed={tab===k} className={tab===k?'btn-primary':'btn-soft'} onClick={()=>changeFilter(()=>setTab(k))}>{l}</button>)}</div>{appointmentsQ.isPending||visitsQ.isPending?<p className="py-8 text-center text-sm text-slate-500">Đang tải danh sách…</p>:<div className="overflow-x-auto"><table className="min-w-full text-sm text-left"><thead className="bg-slate-50 text-slate-500"><tr><th className="p-3">Giờ / mã</th><th className="p-3">Bệnh nhân</th><th className="p-3">Chuyên khoa / bác sĩ</th><th className="p-3">Trạng thái</th><th className="p-3"/></tr></thead><tbody className="divide-y divide-slate-100">{shown.map(r=><tr key={r.key} className={selectedKey===r.key?'bg-sky-50':'hover:bg-slate-50'}><td className="p-3 whitespace-nowrap"><b className="tabular-nums">{time(r.at,zone)}</b><div className="text-xs text-slate-500 break-all"><Highlight value={r.code} query={search}/></div></td><td className="p-3"><b><Highlight value={r.name} query={search}/></b><div className="text-xs text-slate-500"><Highlight value={r.patientCode} query={search}/></div></td><td className="p-3">{specialtyName(r.specialtyId)}<div className="text-xs text-slate-500">{doctorName(r.doctorId)}</div></td><td className="p-3"><span className={r.kind==='A'?'rounded-full bg-amber-50 text-amber-800 px-2 py-1 text-xs':'rounded-full bg-emerald-50 text-emerald-800 px-2 py-1 text-xs'}>{r.kind==='A'?'Chờ tiếp nhận':visitLabels[r.item.status]??r.item.status}</span></td><td className="p-3"><button type="button" className="btn-outline" disabled={busy} onClick={()=>{setSelectedKey(r.key);setError('');}}>{selectedKey===r.key?'Đã chọn':'Chọn'}</button></td></tr>)}</tbody></table>{!shown.length&&<p className="py-8 text-center text-slate-500">Không có bệnh nhân phù hợp.</p>}</div>}
    <div className="mt-4 flex justify-between items-center text-xs text-slate-500"><span>{filtered.length} kết quả · Trang {page}</span><div className="flex gap-2"><button type="button" className="btn-outline" disabled={page<=1||busy} onClick={()=>setPage(x=>x-1)}>Trước</button><button type="button" className="btn-outline" disabled={page*12>=filtered.length||busy} onClick={()=>setPage(x=>x+1)}>Sau</button></div></div>
   </Panel>
   <div className="space-y-4 work-sticky-detail"><Panel title="Thông tin tiếp nhận">{selected?<div className="space-y-3"><div className="rounded-xl bg-sky-50 p-4"><h3 className="font-bold text-lg text-slate-800">{selected.name}</h3><p className="text-xs text-slate-500">{selected.patientCode}</p><p className="mt-2 text-sm">{specialtyName(selected.specialtyId)} · {doctorName(selected.doctorId)}</p></div><p className="text-sm"><b>Dịch vụ:</b> {selected.item.serviceSnapshot.name}</p><p className="text-sm"><b>Mã:</b> {selected.code}</p>{selected.kind==='A'?<><button type="button" className="btn-primary w-full justify-center" disabled={busy||!isToday||!hasFreshLists||!access.can('apt.appointment.check-in')} onClick={()=>void checkIn()}>{busy?'Đang tiếp nhận…':'Xác nhận tiếp nhận'}</button>
      <div className="grid gap-2">{(['cancel','reschedule','no-show'] as const).map(action=><button key={action} type="button" className="btn-outline" disabled={busy||!!appointmentAction||!hasFreshLists||!access.can('apt.appointment.'+action)||!canModifyAppointment(selected.item)||(action==='no-show'&&!canMarkAppointmentNoShow(selected.item))} onClick={access.protect('apt.appointment.'+action,()=>setAppointmentAction({item:selected.item,action}))}>{action==='cancel'?'Hủy lịch':action==='reschedule'?'Đổi lịch':'Ghi nhận không đến'}</button>)}</div>
      {appointmentActionBlocker(selected.item,'no-show')&&<p className="text-xs text-slate-600">{appointmentActionBlocker(selected.item,'no-show')}</p>}
      </>:<p className="text-sm text-emerald-700">{visitLabels[selected.item.status]??selected.item.status}</p>}</div>:<p className="py-4 text-sm text-slate-500">Chọn một bệnh nhân trong danh sách để thực hiện tiếp nhận.</p>}</Panel>
    {selectedVisit&&<VisitCancellationPanel key={'cancel:'+selectedVisit.id} visit={selectedVisit} disabled={busy||!hasFreshLists} onRefresh={async()=>{await refresh();}}/>}
    {selectedVisit&&selectedVisit.status!=='CANCELLED'&&<VisitCompletionPanel key={selectedVisit.id} visitId={selectedVisit.id} patientId={selectedVisit.patientId}/>}
    {selectedVisit&&selectedVisit.status!=='CANCELLED'&&<VisitCompletionEvidencePanel key={"evidence:"+selectedVisit.id} visitId={selectedVisit.id} patientId={selectedVisit.patientId}/>}
    {selectedVisit&&selectedVisit.status!=='CANCELLED'&&<Panel title="Nhu cầu khám đa khoa"><div className="space-y-3"><p className="rounded-lg bg-slate-50 p-3 text-sm">Chuyên khoa chính: <b>{specialtyName(selectedVisit.assignment.specialtyId)}</b></p>{journey.isPending?<p className="text-sm text-slate-500">Đang kiểm tra yêu cầu…</p>:journey.isError?<p role="alert" className="text-sm text-rose-600">{message(journey.error)}</p>:saved?<div className="rounded-lg bg-emerald-50 p-3 text-sm space-y-2"><b>Đã ghi nhận · {saved.status}</b><p>{saved.requestedSpecialtyIds.map(specialtyName).join(', ')}</p><p>{saved.notes}</p><p className="text-xs text-slate-600">Chưa tự động tạo lịch hoặc chạy AI.</p></div>:<><input className="field" value={needSearch} onChange={e=>setNeedSearch(e.target.value)} placeholder="Tìm chuyên khoa bổ sung" disabled={busy}/><div className="max-h-48 overflow-y-auto space-y-2">{options.specialties.filter(s=>s.status==='ACTIVE'&&s.id!==selectedVisit.assignment.specialtyId&&textMatches(needSearch,[s.name,s.specialtyCode])).map(s=><label key={s.id} className="flex gap-2 items-center rounded-lg border border-slate-100 p-2 text-sm"><input type="checkbox" checked={needs.includes(s.id)} disabled={busy||selectedVisit.status!=='WAITING'||(!needs.includes(s.id)&&needs.length>=5)} onChange={e=>setNeeds(old=>e.target.checked?[...old,s.id]:old.filter(id=>id!==s.id))}/>{s.name}</label>)}</div><p className="text-xs text-slate-500">{needs.length}/5 chuyên khoa bổ sung</p><textarea className="field min-h-20" placeholder="Ghi chú nhu cầu (không phải chẩn đoán)" value={notes} maxLength={500} onChange={e=>setNotes(e.target.value)} disabled={busy||selectedVisit.status!=='WAITING'}/><button type="button" className="btn-primary w-full justify-center" disabled={busy||!hasFreshLists||!needs.length||selectedVisit.status!=='WAITING'||!access.can('apt.appointment.check-in')} onClick={()=>void saveNeeds()}>Lưu nhu cầu khám đa khoa</button></>}</div></Panel>}
   </div>
  </div>
 </div>;
}
