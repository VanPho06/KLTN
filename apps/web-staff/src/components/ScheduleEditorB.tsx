import { useState, useRef, type FormEvent } from 'react';
import { Field, SelectBox } from './UI';
import { useActionAccess } from '../lib/action-access';
import { todayLocal, schedulingError, reviewSchedule, type DoctorSchedule, type Practitioner, type ScheduleConfiguration, type ScheduleMode, type ScheduleReviewInput, type ScheduleReviewResult } from '../features/scheduling-api';
import type { Room } from '../features/rooms-api';
import type { Specialty } from '../features/specialties-api';
import type { Department } from '../features/departments-api';
import { addDays, addShift, addRest, buildConfiguration, clock, minute, reviewFingerprint, reviewMatches, type WindowForm, type ExceptionForm } from '../features/schedule-editor-review';
const DAYS=['T2','T3','T4','T5','T6','T7','CN'];
const modeOptions=[{value:'IN_PERSON',label:'Trực tiếp'},{value:'ONLINE',label:'Trực tuyến'}];
const choices=(label:string,items:{value:string;label:string}[],current='')=>[{value:'',label},...items,...(current&&!items.some(x=>x.value===current)?[{value:current,label:`${current} (không có trong danh mục)`}]:[])];
function validTime(w:WindowForm){try{return minute(w.start)<minute(w.end,true);}catch{return false;}}
function TimeField({label,value,onChange}:{label:string;value:string;onChange:(v:string)=>void}){return <input aria-label={label} className="field" placeholder="HH:mm" maxLength={5} value={value} onChange={e=>onChange(e.target.value)}/>;}
function Stats({label,value}:{label:string;value:string|number}){return <div className="rounded-lg border bg-white p-3"><div className="text-xs text-slate-500">{label}</div><div className="mt-1 text-xl font-semibold">{value}</div></div>;}
export function ScheduleEditorB({initial,practitioners,specialties,departments,rooms,pending,error,catalogError,catalogLoading,onSave}:{
  initial?:DoctorSchedule; practitioners:Practitioner[]; specialties:Specialty[]; departments:Department[]; rooms:Room[]; pending:boolean; error:string|null; catalogError:string|null; catalogLoading:boolean;
  onSave:(config:ScheduleConfiguration,practitionerId:string,specialtyId:string,publishReason?:string)=>Promise<void>;
}){
  const access=useActionAccess(), permission=initial?'apt.schedule.update':'apt.schedule.create';
  const [department,setDepartment]=useState('');
  const [specialtyId,setSpecialtyId]=useState(initial?.specialtyId??'');
  const [practitionerId,setPractitionerId]=useState(initial?.practitionerId??'');
  const [roomId,setRoomId]=useState(initial?.roomId??'');
  const [from,setFrom]=useState(initial?.validFromDate??todayLocal());
  const [to,setTo]=useState(initial?.validToDate??addDays(todayLocal(),6));
  const [duration,setDuration]=useState(String(initial?.slotDurationMinutes??30));
  const [capacity,setCapacity]=useState(String(initial?.capacityPerSlot??1));
  const [windows,setWindows]=useState<WindowForm[]>(initial?initial.weeklyWindows.map(w=>({dayOfWeek:w.dayOfWeek,start:clock(w.startMinute),end:clock(w.endMinute),mode:w.mode})):[]);
  const [exceptions,setExceptions]=useState<ExceptionForm[]>(initial?initial.exceptions.map(e=>({date:e.date,start:clock(e.startMinute),end:clock(e.endMinute),reason:e.reason})):[]);
  const [days,setDays]=useState<number[]>([1,2,3,4,5]);
  const [shiftStart,setShiftStart]=useState('08:00'),[shiftEnd,setShiftEnd]=useState('12:00'),[mode,setMode]=useState<ScheduleMode>('IN_PERSON');
  const [restFrom,setRestFrom]=useState(from),[restTo,setRestTo]=useState(from);
  const [restPreset,setRestPreset]=useState<'FULL'|'AM'|'PM'|'CUSTOM'>('FULL');
  const [restStart,setRestStart]=useState('08:00'),[restEnd,setRestEnd]=useState('12:00'),[restReason,setRestReason]=useState('');
  const [localError,setLocalError]=useState<string|null>(null);
  const [review,setReview]=useState<{fingerprint:string;result:ScheduleReviewResult}|null>(null);
  const [reviewing,setReviewing]=useState(false),[saving,setSaving]=useState(false);
  const [publishReason,setPublishReason]=useState('');
  const busyRef=useRef(false);
  const busy=reviewing||saving||pending;
  const chosenSpecialty=specialties.find(s=>s.id===specialtyId);
  const selectedDepartment=initial?(chosenSpecialty?.departmentId??''):department;
  const activeDepartments=departments.filter(d=>d.status==='ACTIVE');
  const activeSpecialties=specialties.filter(s=>s.status==='ACTIVE'&&activeDepartments.some(d=>d.id===s.departmentId));
  const availableSpecialties=activeSpecialties.filter(s=>!selectedDepartment||s.departmentId===selectedDepartment);
  const availableDoctors=practitioners.filter(d=>specialtyId?d.specialtyIds.includes(specialtyId):d.specialtyIds.some(id=>availableSpecialties.some(s=>s.id===id)));
  const availableRooms=rooms.filter(r=>r.status==='ACTIVE'&&r.roomType==='CONSULTATION'&&(r.departmentId===null||r.departmentId===(chosenSpecialty?.departmentId??selectedDepartment)));
  const hasInPerson=windows.some(w=>w.mode==='IN_PERSON');
  let input:ScheduleReviewInput|null=null,config:ScheduleConfiguration|null=null,validation:string|null=null;
  try{
    if(catalogLoading||catalogError)throw Error('Danh mục chưa sẵn sàng.');
    if(!specialtyId||!availableSpecialties.some(s=>s.id===specialtyId)||!practitionerId||!availableDoctors.some(d=>d.practitionerId===practitionerId))throw Error('Chọn chuyên khoa và bác sĩ hợp lệ.');
    if(roomId&&!availableRooms.some(r=>r.id===roomId))throw Error('Phòng khám không còn phù hợp.');
    config=buildConfiguration({roomId,from,to,duration,capacity,windows,exceptions});
    input=initial?{kind:'UPDATE',scheduleId:initial.id,input:{...config,expectedVersion:initial.version}}:{kind:'CREATE',input:{...config,practitionerId,specialtyId}};
  }catch(e){validation=e instanceof Error?e.message:'Cấu hình không hợp lệ.';}
  const checked=reviewMatches(review,input)?review?.result:null;
  const reason=publishReason.trim();
  const reasonValid=!!reason&&reason.length<=500&&!/[\u0000-\u001f]/.test(reason);
  const editable=!initial||['DRAFT','SUSPENDED'].includes(initial.status);
  const canSave=!!checked&&!!config&&editable&&!busy&&access.can(permission);
  const canPublish=canSave&&!!checked?.canPublish&&reasonValid&&access.can('apt.schedule.publish');
  function invalidate(){setReview(null);setLocalError(null);}
  function changeWindows(next:WindowForm[]){setWindows(next);if(!next.some(w=>w.mode==='IN_PERSON'))setRoomId('');invalidate();}
  function patchWindow(i:number,patch:Partial<WindowForm>){changeWindows(windows.map((w,j)=>i===j?{...w,...patch}:w));}
  function patchException(i:number,patch:Partial<ExceptionForm>){setExceptions(old=>old.map((w,j)=>i===j?{...w,...patch}:w));invalidate();}
  function appendShift(){try{changeWindows(addShift(windows,days,shiftStart,shiftEnd,mode,duration));}catch(e){setLocalError(schedulingError(e));}}
  function appendRest(){try{setExceptions(addRest(exceptions,windows,duration,from,to,restFrom,restTo,restPreset,restStart,restEnd,restReason));invalidate();}catch(e){setLocalError(schedulingError(e));}}
  async function check(){if(!input||busyRef.current||busy||!editable||!access.canNow(permission))return;busyRef.current=true;setReviewing(true);invalidate();const snapshot=input;try{const result=await reviewSchedule(snapshot);if(result.previewOnly!==true||typeof result.canPublish!=='boolean')throw Error('Phản hồi review không hợp lệ; kiểm tra S2.');setReview({fingerprint:reviewFingerprint(snapshot),result});}catch(e){setLocalError(schedulingError(e));}finally{busyRef.current=false;setReviewing(false);}}
  async function save(publish:boolean){if(!config||!input||!checked||busyRef.current||busy||!access.canNow(permission)||!editable)return;if(publish&&(!checked.canPublish||!reasonValid||!access.canNow('apt.schedule.publish')))return;busyRef.current=true;setSaving(true);setLocalError(null);try{await onSave(config,practitionerId,specialtyId,publish?reason:undefined);}catch(e){setLocalError(schedulingError(e));setReview(null);}finally{busyRef.current=false;setSaving(false);}}
  function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();void save(false);}
  const weeklyMinutes=windows.filter(validTime).reduce((n,w)=>n+minute(w.end,true)-minute(w.start),0);
  const visibleWindows=windows.filter(w=>validTime(w)&&w.dayOfWeek>=1&&w.dayOfWeek<=7);
  return <form onSubmit={submit} className="space-y-5">
    <fieldset disabled={busy||!editable} className="space-y-5 min-w-0">
      <section className="rounded-xl border p-4 space-y-3"><h3 className="font-semibold">1. Thông tin lịch làm việc</h3>
        {catalogError&&<p role="alert" className="text-sm text-rose-600">{catalogError}</p>}
        {catalogLoading&&<p className="text-sm text-slate-500">Đang tải danh mục...</p>}
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Khoa">{initial?<input readOnly className="field" value={departments.find(d=>d.id===selectedDepartment)?.name??selectedDepartment}/>:<SelectBox label="Khoa" value={department} onChange={v=>{setDepartment(v);setSpecialtyId('');setPractitionerId('');setRoomId('');invalidate();}} options={choices('Tất cả khoa',activeDepartments.map(d=>({value:d.id,label:d.name})),department)}/>}</Field>
          <Field label="Chuyên khoa" required>{initial?<input readOnly className="field" value={chosenSpecialty?.name??specialtyId}/>:<SelectBox label="Chuyên khoa" value={specialtyId} onChange={v=>{setSpecialtyId(v);setPractitionerId('');setRoomId('');invalidate();}} options={choices('Chọn chuyên khoa',availableSpecialties.map(s=>({value:s.id,label:s.name})),specialtyId)}/>}</Field>
          <Field label="Bác sĩ" required>{initial?<input readOnly className="field" value={practitioners.find(d=>d.practitionerId===practitionerId)?.fullName??practitionerId}/>:<SelectBox label="Bác sĩ" value={practitionerId} onChange={v=>{setPractitionerId(v);invalidate();}} options={choices('Chọn bác sĩ',availableDoctors.map(d=>({value:d.practitionerId,label:`${d.fullName} (${d.staffCode})`})),practitionerId)}/>}</Field>
          <Field label="Phòng khám trực tiếp" hint="Phòng CONSULTATION cùng khoa hoặc phòng dùng chung. Chỉ lịch ONLINE không gắn phòng."><SelectBox label="Phòng khám" value={roomId} onChange={v=>{setRoomId(v);invalidate();}} options={choices('Không chọn phòng',availableRooms.map(r=>({value:r.id,label:`${r.roomCode} - ${r.name}`})),roomId)}/></Field>
          <Field label="Từ ngày" required><input type="date" className="field" value={from} onChange={e=>{setFrom(e.target.value);invalidate();}}/></Field>
          <Field label="Đến ngày" required><input type="date" className="field" min={from} value={to} onChange={e=>{setTo(e.target.value);invalidate();}}/></Field>
        </div>
        <div className="flex flex-wrap gap-2">{[7,14,30,90].map(n=><button key={n} type="button" className="btn-outline" onClick={()=>{try{setTo(addDays(from,n-1));invalidate();}catch(e){setLocalError(schedulingError(e));}}}>{n} ngày</button>)}</div>
        <p className="text-xs text-slate-500">Tối đa 180 ngày, tính cả ngày cuối.</p>
        <div className="grid gap-3 md:grid-cols-2"><Field label="Thời lượng mỗi slot (phút)" required><input type="number" min={1} max={1440} className="field" value={duration} onChange={e=>{setDuration(e.target.value);invalidate();}}/></Field><Field label="Sức chứa mỗi slot" required><input type="number" min={1} max={20} className="field" value={capacity} onChange={e=>{setCapacity(e.target.value);invalidate();}}/></Field></div>
        <div className="flex flex-wrap gap-2">{[10,15,20,30,45,60].map(n=><button key={n} type="button" className={duration===String(n)?'btn-primary':'btn-outline'} onClick={()=>{setDuration(String(n));invalidate();}}>{n} phút</button>)}</div>
      </section>
      <section className="rounded-xl border p-4 space-y-4"><h3 className="font-semibold">2. Khoảng làm việc hằng tuần</h3>
        <div className="flex flex-wrap gap-2">{[{label:'T2–T6',value:[1,2,3,4,5]},{label:'T2–T7',value:[1,2,3,4,5,6]},{label:'Cuối tuần',value:[6,7]},{label:'Cả tuần',value:[1,2,3,4,5,6,7]}].map(x=><button key={x.label} type="button" className="btn-outline" onClick={()=>setDays(x.value)}>{x.label}</button>)}</div>
        <div className="flex flex-wrap gap-2">{DAYS.map((d,i)=><button key={d} type="button" aria-pressed={days.includes(i+1)} className={days.includes(i+1)?'btn-primary':'btn-outline'} onClick={()=>setDays(old=>old.includes(i+1)?old.filter(x=>x!==i+1):[...old,i+1])}>{d}</button>)}</div>
        <div className="grid gap-3 md:grid-cols-3"><Field label="Giờ bắt đầu"><TimeField label="Bắt đầu ca" value={shiftStart} onChange={setShiftStart}/></Field><Field label="Giờ kết thúc"><TimeField label="Kết thúc ca" value={shiftEnd} onChange={setShiftEnd}/></Field><Field label="Hình thức"><SelectBox label="Hình thức ca" value={mode} onChange={v=>setMode(v as ScheduleMode)} options={modeOptions}/></Field></div>
        <div className="flex flex-wrap gap-2">{[['Ca sáng','08:00','12:00'],['Ca chiều','13:00','17:00'],['Ca tối','18:00','21:00']].map(([l,a,b])=><button type="button" key={l} className="btn-outline" onClick={()=>{setShiftStart(a);setShiftEnd(b);}}>{l}</button>)}<button type="button" className="btn-primary" disabled={!days.length||windows.length+days.length>50} onClick={appendShift}>+ Thêm ca cho {days.length} ngày</button></div>
        <div className="overflow-x-auto"><div className="min-w-[540px] grid grid-cols-7 gap-1"><div className="col-span-7 text-xs text-slate-500">Lịch tuần · 00:00–24:00 · xanh: trực tiếp, tím: trực tuyến</div>{DAYS.map((d,i)=><div key={d}><div className="text-center text-xs font-semibold mb-1">{d}</div><div className="relative h-48 rounded border bg-slate-50" style={{backgroundImage:'repeating-linear-gradient(to bottom, transparent 0%, transparent calc(25% - 1px), #cbd5e1 calc(25% - 1px), #cbd5e1 25%)'}}>{visibleWindows.filter(w=>w.dayOfWeek===i+1).map((w,j)=><div key={j} title={`${d} ${w.start}–${w.end} ${w.mode}`} className={`absolute inset-x-0.5 rounded text-white text-[10px] leading-tight overflow-hidden ${w.mode==='IN_PERSON'?'bg-teal-600':'bg-indigo-600'}`} style={{top:`${minute(w.start)/14.4}%`,height:`${(minute(w.end,true)-minute(w.start))/14.4}%`}}>{w.start}–{w.end}</div>)}</div></div>)}</div></div>
        <div className="grid grid-cols-2 gap-2"><Stats label="Khoảng làm việc / tuần" value={windows.length}/><Stats label="Giờ làm / tuần" value={(weeklyMinutes/60).toFixed(1)}/></div>
        {windows.map((w,i)=><div key={i} className="grid gap-2 rounded-lg bg-slate-50 p-2 sm:grid-cols-5"><SelectBox label={`Ngày ca ${i+1}`} value={String(w.dayOfWeek)} onChange={v=>patchWindow(i,{dayOfWeek:Number(v)})} options={DAYS.map((d,j)=>({value:String(j+1),label:d}))}/><TimeField label={`Bắt đầu ca ${i+1}`} value={w.start} onChange={v=>patchWindow(i,{start:v})}/><TimeField label={`Kết thúc ca ${i+1}`} value={w.end} onChange={v=>patchWindow(i,{end:v})}/><SelectBox label={`Hình thức ca ${i+1}`} value={w.mode} onChange={v=>patchWindow(i,{mode:v as ScheduleMode})} options={modeOptions}/><button type="button" className="btn-outline" onClick={()=>changeWindows(windows.filter((_,j)=>j!==i))}>Xóa</button></div>)}
        {windows.length>0&&<button type="button" className="btn-outline" onClick={()=>changeWindows([])}>Xóa toàn bộ ca</button>}
        {!windows.length&&<p className="text-sm text-slate-500">Chọn ngày và thêm ít nhất một ca làm việc.</p>}
        {hasInPerson&&!roomId&&<p className="text-sm text-amber-700">Có ca trực tiếp: cần chọn phòng khám ở bước 1.</p>}
      </section>
      <section className="rounded-xl border p-4 space-y-3"><h3 className="font-semibold">3. Ngoại lệ nghỉ / chặn giờ</h3><div className="grid gap-3 md:grid-cols-2"><Field label="Nghỉ từ ngày"><input type="date" className="field" value={restFrom} min={from} max={to} onChange={e=>{setRestFrom(e.target.value);if(restTo<e.target.value)setRestTo(e.target.value);}}/></Field><Field label="Nghỉ đến ngày"><input type="date" className="field" value={restTo} min={restFrom} max={to} onChange={e=>setRestTo(e.target.value)}/></Field><Field label="Khoảng nghỉ"><SelectBox label="Khoảng nghỉ" value={restPreset} onChange={v=>setRestPreset(v as typeof restPreset)} options={[{value:'FULL',label:'Nghỉ cả ngày'},{value:'AM',label:'Nghỉ buổi sáng (trước 12:00)'},{value:'PM',label:'Nghỉ buổi chiều/tối (từ 12:00)'},{value:'CUSTOM',label:'Tùy chỉnh'}]}/></Field><Field label="Lý do"><input className="field" maxLength={500} value={restReason} onChange={e=>setRestReason(e.target.value)}/></Field></div>
        {restPreset==='CUSTOM'&&<div className="grid gap-3 grid-cols-2"><Field label="Bắt đầu nghỉ"><TimeField label="Bắt đầu nghỉ" value={restStart} onChange={setRestStart}/></Field><Field label="Kết thúc nghỉ"><TimeField label="Kết thúc nghỉ" value={restEnd} onChange={setRestEnd}/></Field></div>}
        <p className="text-xs text-slate-500">Chỉ thêm phần giao với ca làm việc. Không tự làm tròn nếu lệch biên slot. Tối đa 200 ngoại lệ.</p><button type="button" className="btn-outline" onClick={appendRest}>+ Thêm khoảng nghỉ</button>
        {exceptions.map((e,i)=><div key={i} className="grid gap-2 rounded-lg bg-slate-50 p-2 sm:grid-cols-5"><input aria-label={`Ngày ngoại lệ ${i+1}`} type="date" className="field" value={e.date} onChange={x=>patchException(i,{date:x.target.value})}/><TimeField label={`Bắt đầu nghỉ ${i+1}`} value={e.start} onChange={v=>patchException(i,{start:v})}/><TimeField label={`Kết thúc nghỉ ${i+1}`} value={e.end} onChange={v=>patchException(i,{end:v})}/><input aria-label={`Lý do nghỉ ${i+1}`} className="field" maxLength={500} value={e.reason} onChange={x=>patchException(i,{reason:x.target.value})}/><button type="button" className="btn-outline" onClick={()=>{setExceptions(exceptions.filter((_,j)=>j!==i));invalidate();}}>Xóa</button></div>)}
      </section>
      <section className="rounded-xl border p-4 space-y-3"><h3 className="font-semibold">4. Kiểm tra và xác nhận lịch</h3>
        {validation&&<p className="text-sm text-amber-700">{validation}</p>}
        <button type="button" className="btn-outline" disabled={!input||busy||!editable||!access.can(permission)} onClick={()=>void check()}>{reviewing?'Đang kiểm tra...':'Kiểm tra lịch làm việc'}</button>
        {checked&&<><div className="rounded-lg bg-slate-50 p-3 text-sm space-y-1"><p className="font-semibold">{practitioners.find(d=>d.practitionerId===practitionerId)?.fullName??practitionerId} · {chosenSpecialty?.name??specialtyId}</p><p>{departments.find(d=>d.id===chosenSpecialty?.departmentId)?.name??''} · {rooms.find(r=>r.id===roomId)?.name??(roomId?'Phòng đã chọn':'Chỉ khám trực tuyến')}</p><p>Hiệu lực {from} – {to} · {duration} phút/slot · {capacity} chỗ/slot · {exceptions.length} khoảng nghỉ</p></div><p className={`text-sm ${checked.canPublish?'text-emerald-700':'text-rose-600'}`} role="status">{checked.canPublish?'Không phát hiện xung đột tại thời điểm kiểm tra.':checked.issue?.message??'Chưa thể công bố.'}</p><p className="text-xs text-slate-500">Kiểm tra lúc {new Date(checked.checkedAt).toLocaleString('vi-VN',{timeZone:checked.timeZone})}. Nếu xung đột, hiển thị xung đột đầu tiên. Kết quả chỉ đọc, không giữ chỗ.</p><div className="grid grid-cols-2 sm:grid-cols-3 gap-2"><Stats label="Ngày có ca trong hiệu lực" value={checked.workingDays}/><Stats label="Giờ trong hiệu lực" value={(checked.totalMinutes/60).toFixed(1)}/><Stats label="Slot dự kiến trong hiệu lực" value={checked.totalSlots}/><Stats label="Chỗ khám dự kiến" value={checked.totalCapacity}/><Stats label="Giờ tuần mẫu" value={(checked.weeklyMinutes/60).toFixed(1)}/><Stats label="Slot tuần mẫu" value={checked.weeklySlots}/></div><p className="text-xs text-slate-500">Tổng trong hiệu lực đã trừ ngoại lệ; có thể gồm thời gian quá khứ, không phải số slot có thể đặt ngay.</p></>}
        {access.can('apt.schedule.publish')&&<Field label="Lý do công bố" hint="Chỉ bắt buộc khi Lưu và công bố."><input className="field" value={publishReason} maxLength={500} onChange={e=>setPublishReason(e.target.value)}/></Field>}
        <div className="flex flex-wrap gap-2"><button type="submit" className="btn-outline" disabled={!canSave} data-required-permission={permission}>{saving||pending?'Đang lưu...':initial?'Lưu thay đổi':'Lưu bản nháp'}</button><button type="button" className="btn-primary" disabled={!canPublish} data-required-permission="apt.schedule.publish" onClick={()=>void save(true)}>Lưu và công bố</button></div>
        <p className="text-xs text-slate-500">Công bố sẽ kiểm tra lại trong transaction. Công bố không tự sinh slot; lưu nháp vẫn được phép nếu chỉ có xung đột công bố.</p>
      </section>
    </fieldset>
    {(localError||error)&&<p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{localError||error}</p>}
  </form>;
}
