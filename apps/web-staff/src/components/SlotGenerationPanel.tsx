import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Field, Panel, SelectBox } from './UI';
import { SchedulingHierarchyFields, scheduleMatchesHierarchy, type SchedulingHierarchy, type useSchedulingHierarchy } from './SchedulingHierarchyFields';
import { addCalendarDays, dateRangeValid, formatInZone, generateSlots, minutesToTime, previewSlots, schedulingError, todayLocal, type DoctorSchedule, type SlotPreview, type PreviewSlot } from '../features/scheduling-api';
import { useActionAccess } from '../lib/action-access';
import { matchesPreview, previewCanGenerate } from '../features/slot-generation-review';

const emptyHierarchy: SchedulingHierarchy = {departmentId:'', specialtyId:'', practitionerId:''};
const days = ['Thứ Hai','Thứ Ba','Thứ Tư','Thứ Năm','Thứ Sáu','Thứ Bảy','Chủ nhật'];
const statusLabels = {OPEN:'Còn chỗ',FULL:'Đầy',BLOCKED:'Bị khóa',CLOSED:'Đã đóng'};
function localToday(zone: string) {
  const parts = new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const part=(type:string)=>parts.find(p=>p.type===type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}
function time(iso:string, zone:string) {return new Intl.DateTimeFormat('vi-VN',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(iso));}
function DayTimeline({slots,zone,exceptions}:{slots:PreviewSlot[];zone:string;exceptions:DoctorSchedule['exceptions']}) {
  const minute=(iso:string)=>{const parts=new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(iso));return Number(parts.find(p=>p.type==='hour')?.value)*60+Number(parts.find(p=>p.type==='minute')?.value);};
  const pos=(start:number,end:number)=>({left:`${start/1440*100}%`,width:`${(end-start)/1440*100}%`});
  return <div className="mb-2 overflow-x-auto" aria-label="Trục thời gian trong ngày">
    <div className="min-w-[560px] pb-5">
      <div className="relative h-8 rounded border border-slate-200 bg-slate-50">
        {[0,360,720,1080,1440].map(n=><div key={n} className="absolute top-0 h-full border-l border-slate-300" style={{left:`${n/1440*100}%`}}><span className={`absolute top-8 text-[10px] tabular-nums text-slate-500 ${n===1440?'-translate-x-full':n===0?'':'-translate-x-1/2'}`}>{minutesToTime(n)}</span></div>)}
        {exceptions.map((e,i)=><div key={`block-${i}`} className="absolute inset-y-0 border-x border-amber-400 bg-amber-100" style={pos(e.startMinute,e.endMinute)} title={`Ngoại lệ nghỉ ${minutesToTime(e.startMinute)}–${minutesToTime(e.endMinute)}`}/>)}
        {slots.map(s=>{const start=minute(s.startAt),finish=minute(s.endAt),end=finish<=start?1440:finish;return <div key={`${s.startAt}/${s.endAt}/${s.mode}`} className={`absolute inset-y-1 rounded-sm border border-white ${s.state==='NEW'?'bg-emerald-500':s.state==='EXISTING'?'bg-slate-400':'bg-rose-500'}`} style={pos(start,end)} title={`${time(s.startAt,zone)}–${time(s.endAt,zone)} · ${s.state==='NEW'?'Tạo mới':s.state==='EXISTING'?'Đã tồn tại':'Xung đột'}`}/>;})}
      </div>
    </div>
  </div>;
}
function PreviewTimeline({preview,schedule}: {preview:SlotPreview;schedule:DoctorSchedule}) {
  const grouped = new Map<string,PreviewSlot[]>();
  for(const s of preview.slots) {const group=grouped.get(s.date)??[];group.push(s);grouped.set(s.date,group);}
  for(const e of schedule.exceptions) if(e.date>=preview.fromDate&&e.date<=preview.toDate&&!grouped.has(e.date))grouped.set(e.date,[]);
  const stats = [
    ['Ứng viên',preview.totalCandidateCount],['Tạo mới dự kiến',preview.newCount],['Đã tồn tại',preview.existingCount],
    ['Đã qua giờ',preview.skippedPastCount],['Xung đột',preview.conflictCount],['Chỗ khám mới dự kiến',preview.newCapacity],
  ] as const;
  return <div className="mt-4 space-y-3" aria-label="Kết quả xem trước slot">
    <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
      {stats.map(([label,value])=><div key={label} className="rounded-lg border border-slate-200 p-3"><div className="text-xs text-slate-500">{label}</div><div className="mt-1 text-xl font-bold tabular-nums">{value}</div></div>)}
    </div>
    <p className="text-xs text-slate-500">Đối chiếu lúc {formatInZone(preview.cutoffAt,preview.timeZone)} · {preview.timeZone}. Xem trước chỉ đọc, không giữ chỗ, không ghi dữ liệu. Ngoại lệ nghỉ đã được loại khỏi phương án; không tính là slot ứng viên.</p>
    {preview.conflictCount>0 && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">Có slot xung đột hoặc không khớp cấu hình. Chưa thể sinh slot; kiểm tra lại lịch nguồn, bác sĩ và phòng, rồi xem trước lại.</p>}
    {preview.slots.length===0 && <p className="text-sm text-slate-500">Không còn slot tương lai trong khoảng đã chọn.</p>}
    {grouped.size>0 && <div className="rounded-lg border p-3">
      <div className="mb-3 flex flex-wrap gap-3 text-xs"><span className="text-emerald-800">● Tạo mới</span><span className="text-slate-600">● Đã tồn tại</span><span className="text-rose-700">● Xung đột</span><span className="text-amber-700">● Ngoại lệ nghỉ</span></div>
      <div className="max-h-[28rem] space-y-4 overflow-y-auto">
        {Array.from(grouped.entries()).sort(([a],[b])=>a.localeCompare(b)).map(([date,slots])=><section key={date} className="border-b pb-3 last:border-0">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm"><strong>{date.slice(8,10)}/{date.slice(5,7)}/{date.slice(0,4)}</strong><span className="text-xs text-slate-500">{slots.length} slot · {slots.filter(s=>s.state==='NEW').length} mới · {slots.filter(s=>s.state==='EXISTING').length} có sẵn</span></div>
          <DayTimeline slots={slots} zone={preview.timeZone} exceptions={schedule.exceptions.filter(e=>e.date===date)}/>
          <div className="flex flex-wrap gap-2">
            {slots.map(s=><div key={`${s.startAt}/${s.endAt}/${s.mode}`} className={`min-w-[132px] rounded-md border px-2 py-2 text-xs ${s.state==='NEW'?'border-emerald-200 bg-emerald-50 text-emerald-900':s.state==='EXISTING'?'border-slate-300 bg-slate-50 text-slate-700':'border-rose-200 bg-rose-50 text-rose-800'}`}>
              <div className="font-semibold tabular-nums">{time(s.startAt,preview.timeZone)}–{time(s.endAt,preview.timeZone)}</div>
              <div>{s.mode==='ONLINE'?'Trực tuyến':'Trực tiếp'} · {s.capacity} chỗ</div>
              <div>{s.state==='NEW'?'Tạo mới':s.state==='EXISTING'?`Đã tồn tại · ${statusLabels[s.existingStatus]} (${s.remainingCapacity}/${s.capacity})`:s.conflictCode==='SLOT_CONFLICT'?'Xung đột bác sĩ/phòng':'Không khớp cấu hình'}</div>
            </div>)}
          </div>
        </section>)}
      </div>
    </div>}
  </div>;
}

export function SlotGenerationPanel({schedules,options,loading,error,onRefresh}:{schedules:DoctorSchedule[];options:ReturnType<typeof useSchedulingHierarchy>;loading:boolean;error:unknown;onRefresh:()=>void}) {
  const actionAccess=useActionAccess();
  const client=useQueryClient();
  const [hierarchy,setHierarchy]=useState<SchedulingHierarchy>(emptyHierarchy);
  const [id,setId]=useState('');
  const [from,setFrom]=useState(todayLocal());
  const [to,setTo]=useState(addCalendarDays(todayLocal(),6));
  const keys=useRef(new Map<string,string>());
  const busyRef=useRef(false);
  const available=schedules.filter(s=>s.status==='PUBLISHED' && s.validToDate>=localToday(s.timeZone) && scheduleMatchesHierarchy(s,hierarchy,options.specialties));
  const schedule=available.find(s=>s.id===id);
  const doctorName=(doctorId:string)=>options.practitioners.find(p=>p.practitionerId===doctorId)?.fullName??doctorId;
  const specialtyName=(specialtyId:string)=>options.specialties.find(s=>s.id===specialtyId)?.name??specialtyId;
  const departmentName=(specialtyId:string)=>options.departments.find(d=>d.id===options.specialties.find(s=>s.id===specialtyId)?.departmentId)?.name??'—';
  const previewMutation=useMutation({mutationFn:({scheduleId,fromDate,toDate}:{scheduleId:string;fromDate:string;toDate:string})=>previewSlots(scheduleId,fromDate,toDate)});
  const generateMutation=useMutation({mutationFn:({scheduleId,expectedScheduleVersion,fromDate,toDate,key}:{scheduleId:string;expectedScheduleVersion:number;fromDate:string;toDate:string;key:string})=>generateSlots(scheduleId,{expectedScheduleVersion,fromDate,toDate},key),onSuccess:()=>{void client.invalidateQueries({queryKey:['s2','appointment-slots']});}});
  const busy=previewMutation.isPending||generateMutation.isPending;
  const earliest=schedule?(schedule.validFromDate>localToday(schedule.timeZone)?schedule.validFromDate:localToday(schedule.timeZone)):todayLocal();
  const valid=!!schedule&&dateRangeValid(from,to,31)&&from>=earliest&&to<=schedule.validToDate;
  const preview=previewMutation.data;
  const ready=valid&&matchesPreview(preview,schedule,from,to);
  const canGenerate=ready&&previewCanGenerate(preview)&&!generateMutation.isSuccess&&actionAccess.can('apt.slot.generate');
  function resetResults(){previewMutation.reset();generateMutation.reset();}
  function choose(next:string){if(busyRef.current)return;setId(next);resetResults();const s=available.find(item=>item.id===next);if(!s)return;const today=localToday(s.timeZone);const start=s.validFromDate>today?s.validFromDate:today;setFrom(start);const end=addCalendarDays(start,6);setTo(end>s.validToDate?s.validToDate:end);}
  function quick(n:number){if(!schedule||!dateRangeValid(from,from,31)||from<earliest||from>schedule.validToDate||busyRef.current)return;const end=addCalendarDays(from,n-1);setTo(end>schedule.validToDate?schedule.validToDate:end);resetResults();}
  async function runPreview(){if(!valid||!schedule||busyRef.current)return;busyRef.current=true;generateMutation.reset();try{await previewMutation.mutateAsync({scheduleId:schedule.id,fromDate:from,toDate:to});}catch{/* mutation exposes error */}finally{busyRef.current=false;}}
  async function runGeneration(){if(!schedule||!canGenerate||!actionAccess.canNow('apt.slot.generate')||busyRef.current)return;busyRef.current=true;const fingerprint=JSON.stringify([schedule.id,schedule.version,from,to]);let key=keys.current.get(fingerprint);if(!key){key=crypto.randomUUID();keys.current.set(fingerprint,key);}try{await generateMutation.mutateAsync({scheduleId:schedule.id,expectedScheduleVersion:schedule.version,fromDate:from,toDate:to,key});keys.current.delete(fingerprint);}catch{/* retain key on any uncertain outcome; retry the identical request */}finally{busyRef.current=false;}}
  return <Panel title="Sinh slot từ lịch đã công bố">
    <fieldset disabled={busy} className="space-y-4 disabled:opacity-80">
      <section>
        <h3 className="mb-3 font-semibold">1. Chọn lịch làm việc</h3>
        <div className="grid gap-3 md:grid-cols-3">
          <SchedulingHierarchyFields value={hierarchy} options={options} onChange={value=>{if(busyRef.current)return;setHierarchy(value);setId('');resetResults();}} />
        </div>
        {options.error&&<p role="alert" className="mt-2 text-sm text-rose-600">{options.error}</p>}
        <div className="mt-3"><Field label="Lịch làm việc đã công bố"><SelectBox label="Lịch làm việc đã công bố" value={id} onChange={choose} options={[{value:'',label:loading?'Đang tải lịch…':'Chọn lịch đã công bố'},...available.map(s=>({value:s.id,label:`${doctorName(s.practitionerId)} · ${specialtyName(s.specialtyId)} · ${s.validFromDate} → ${s.validToDate} · v${s.version}`})),...(id&&!schedule?[{value:id,label:'Lịch đã chọn không còn khả dụng'}]:[])]}/></Field></div>
        <div className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-500"><span>{available.length} lịch phù hợp, còn hiệu lực</span><button type="button" className="btn-ghost" onClick={()=>{resetResults();onRefresh();}}>Tải lại lịch nguồn</button></div>
        {!!error&&<p role="alert" className="text-sm text-rose-600">{schedulingError(error)}</p>}
        {schedule&&<div className="mt-3 rounded-lg border bg-slate-50 p-3 text-sm">
          <div className="font-semibold">{doctorName(schedule.practitionerId)} · {specialtyName(schedule.specialtyId)}</div>
          <p className="text-xs text-slate-500">{departmentName(schedule.specialtyId)} · Đã công bố · v{schedule.version} · {schedule.timeZone}</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-3"><div>Hiệu lực: <strong>{schedule.validFromDate} → {schedule.validToDate}</strong></div><div>Thời lượng: <strong>{schedule.slotDurationMinutes} phút</strong></div><div>Sức chứa: <strong>{schedule.capacityPerSlot} chỗ/slot</strong></div></div>
          <div className="mt-3 flex flex-wrap gap-2">{schedule.weeklyWindows.map((w,i)=><span key={i} className="rounded-md border bg-white px-2 py-1 text-xs">{days[w.dayOfWeek-1]} · {minutesToTime(w.startMinute)}–{minutesToTime(w.endMinute)} · {w.mode==='ONLINE'?'Trực tuyến':'Trực tiếp'}</span>)}</div>
          {schedule.exceptions.length>0&&<div className="mt-2 text-xs text-slate-600">Ngoại lệ nghỉ trong khoảng chọn: {schedule.exceptions.filter(e=>e.date>=from&&e.date<=to).length}<div className="mt-1 flex flex-wrap gap-1">{schedule.exceptions.filter(e=>e.date>=from&&e.date<=to).map((e,i)=><span key={i} className="rounded border border-amber-200 bg-amber-50 px-2 py-1">{e.date} · {minutesToTime(e.startMinute)}–{minutesToTime(e.endMinute)}</span>)}</div></div>}
        </div>}
      </section>
      <section className="border-t pt-4">
        <h3 className="mb-3 font-semibold">2. Chọn khoảng thời gian sinh slot</h3>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Từ ngày"><input aria-label="Từ ngày sinh slot" className="field" type="date" value={from} min={earliest} max={schedule?.validToDate} disabled={!schedule} onChange={e=>{setFrom(e.target.value);resetResults();}}/></Field>
          <Field label="Đến ngày"><input aria-label="Đến ngày sinh slot" className="field" type="date" value={to} min={from||earliest} max={schedule?.validToDate} disabled={!schedule} onChange={e=>{setTo(e.target.value);resetResults();}}/></Field>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">{[1,7,14,30].map(n=><button type="button" key={n} className="btn-outline" disabled={!schedule||!dateRangeValid(from,from,31)||from<earliest||from>schedule.validToDate} onClick={()=>quick(n)}>{n===1?'Một ngày':`${n} ngày`}</button>)}</div>
        <p className="mt-2 text-xs text-slate-500">Từ ngày hiện tại theo timezone lịch, trong thời gian hiệu lực; tối đa 31 ngày và 500 slot ứng viên/lần. Khoảng chọn nhanh tự giới hạn theo ngày hết hiệu lực.</p>
        {!!schedule&&!valid&&<p role="alert" className="mt-2 text-sm text-rose-600">Khoảng ngày không hợp lệ. Kiểm tra ngày bắt đầu, ngày kết thúc và hiệu lực lịch.</p>}
      </section>
      <section className="border-t pt-4">
        <h3 className="mb-3 font-semibold">3. Xem trước và xác nhận</h3>
        <button type="button" className="btn-outline" disabled={!valid||busy} onClick={()=>void runPreview()}>{previewMutation.isPending?'Đang đối chiếu…':'Xem trước slot'}</button>
        {previewMutation.isError&&<p role="alert" className="mt-2 text-sm text-rose-600">{schedulingError(previewMutation.error)}</p>}
        {preview&&!ready&&<p role="alert" className="mt-2 text-sm text-rose-600">Kết quả xem trước không khớp lịch/phiên bản/khoảng ngày hoặc thiếu dữ liệu đối chiếu. Tải lại lịch và xem trước; kiểm tra S2 đã cập nhật.</p>}
        {ready&&schedule&&<PreviewTimeline preview={preview} schedule={schedule}/>}
        {ready&&previewCanGenerate(preview)&&!generateMutation.isSuccess&&<div className="mt-4">
          <p className="mb-2 text-sm text-slate-600">Xác nhận sẽ ghi slot thực tế vào MongoDB. S2 kiểm tra lại quyền, phiên bản, thời gian và xung đột; kết quả có thể thay đổi so với xem trước.</p>
          <button type="button" className="btn-primary" data-required-permission="apt.slot.generate" disabled={!canGenerate||busy} onClick={actionAccess.protect('apt.slot.generate',()=>void runGeneration())}>{generateMutation.isPending?'Đang sinh slot…':generateMutation.isError?'Thử lại yêu cầu sinh slot':'Xác nhận sinh slot'}</button>
        </div>}
        {generateMutation.isError&&<p role="alert" className="mt-3 text-sm text-rose-600">{schedulingError(generateMutation.error)}. Có thể thử lại cùng yêu cầu; nếu lịch thay đổi, tải lại lịch nguồn và xem trước lại.</p>}
        {generateMutation.data&&<div role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          <strong>{generateMutation.data.replayed?'Đã nhận lại kết quả yêu cầu trước':'Đã hoàn tất sinh slot'}</strong>
          <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">{[['Ứng viên',generateMutation.data.data.totalCandidateCount],['Tạo mới',generateMutation.data.data.createdCount],['Đã tồn tại',generateMutation.data.data.existingCount],['Bỏ qua vì đã qua giờ',generateMutation.data.data.skippedPastCount]].map(([label,value])=><div key={label}><div className="text-xs">{label}</div><div className="text-xl font-bold tabular-nums">{value}</div></div>)}</div>
          <p className="mt-2 break-all text-xs">Generation ID: {generateMutation.data.data.generationId} · {formatInZone(generateMutation.data.data.generatedAt,generateMutation.data.data.timeZone)}</p>
          <button type="button" className="btn-outline mt-3" onClick={()=>{resetResults();document.getElementById('slot-list-filters')?.scrollIntoView({behavior:'smooth'});}}>Đến bộ lọc danh sách slot</button>
        </div>}
      </section>
    </fieldset>
  </Panel>;
}
