import {useEffect,useRef,useState} from 'react';
import axios from 'axios';
import {AlertTriangle,CheckCircle2,UserPlus,Search} from 'lucide-react';
import {authenticatedGateway} from '../lib/auth.api';
import {useStaffAccess} from '../lib/staff-access';
import {appointmentError,checkBookingEligibility,type PatientEligibility} from '../features/appointments-api';
import {BookingPatientPicker} from './BookingPatientPicker';
type Sex='MALE'|'FEMALE'|'OTHER'|'UNKNOWN';
type Draft={fullName:string;dateOfBirth:string;sex:Sex;phone:string;email:string;address:string};
type Input=Omit<Draft,'email'|'address'>&{email:string|null;address:string|null};
type Match={patientId:string;patientCode:string;fullName:string;dateOfBirth:string|null;sex:string;status:string;mergedIntoId:string|null;phoneHint:string|null;reasons:string[];level:'BLOCK'|'REVIEW'|'CONTACT';selectable:boolean};
type Review={token:string;level:'CLEAR'|'CONTACT'|'REVIEW'|'BLOCK';matches:Match[];overflow:boolean};
type Body={patient:Input;reviewToken:string;confirmedDifferentPerson:boolean;reason:string|null};
type Pending={key:string;body:Body};
const initial:Draft={fullName:'',dateOfBirth:'',sex:'UNKNOWN',phone:'',email:'',address:''};
const sexLabels:Record<string,string>={MALE:'Nam',FEMALE:'Nữ',OTHER:'Khác',UNKNOWN:'Chưa xác định'};
const statusLabels:Record<string,string>={ACTIVE:'Đang hoạt động',INACTIVE:'Ngừng hoạt động',MERGED:'Đã hợp nhất'};
const reasonLabels:Record<string,string>={NAME_DOB:'Trùng họ tên và ngày sinh',PHONE:'Trùng số điện thoại liên hệ hoặc tài khoản',EMAIL:'Trùng email liên hệ hoặc tài khoản',NAME_CONTACT:'Trùng họ tên và thông tin liên hệ, ngày sinh khác',SEX:'Trùng giới tính',SEX_DIFF:'Giới tính khác; cần kiểm tra lại thông tin',MERGED:'Hồ sơ đã hợp nhất',INACTIVE:'Hồ sơ ngừng hoạt động',UNAVAILABLE:'Hồ sơ không đủ điều kiện'};
const levelLabels={BLOCK:'Không thể tạo mới',REVIEW:'Cần đối chiếu danh tính',CONTACT:'Cảnh báo trùng liên hệ'};
const localToday=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date());
function validate(d:Draft):string|null{
 if(!d.fullName.trim()||d.fullName.trim().length>200||!/[\p{L}]/u.test(d.fullName)||/\p{Cc}/u.test(d.fullName))return 'Vui lòng nhập họ tên hợp lệ (tối đa 200 ký tự).';
 if(!d.dateOfBirth||d.dateOfBirth<'1900-01-01'||d.dateOfBirth>localToday())return 'Ngày sinh phải hợp lệ và không lớn hơn ngày hiện tại.';
 const phone=d.phone.trim().replace(/[\s().-]/g,'');if(!/^(?:0\d{9}|\+?84\d{9})$/.test(phone))return 'Số điện thoại phải có 10 chữ số bắt đầu bằng 0, hoặc dạng +84.';
 if(d.email.trim()&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim()))return 'Email không hợp lệ.';
 if(d.address.trim().length>500||/\p{Cc}/u.test(d.address))return 'Địa chỉ không hợp lệ (tối đa 500 ký tự, nhập trên một dòng).';
 return null;
}
function payload(d:Draft):Input{return {fullName:d.fullName.trim(),dateOfBirth:d.dateOfBirth,sex:d.sex,phone:d.phone.trim(),email:d.email.trim()||null,address:d.address.trim()||null};}
function isReview(x:unknown):x is Review{
 if(!x||typeof x!=='object')return false;const v=x as Partial<Review>;
 return typeof v.token==='string'&&/^[a-f0-9]{64}$/.test(v.token)&&['CLEAR','CONTACT','REVIEW','BLOCK'].includes(String(v.level))&&Array.isArray(v.matches)&&typeof v.overflow==='boolean';
}
export function NewPatientBookingPicker({patient,onChange,disabled,onBusyChange}:{patient:PatientEligibility|null;onChange:(value:PatientEligibility|null)=>void;disabled:boolean;onBusyChange:(value:boolean)=>void}){
 const access=useStaffAccess();
 const [mode,setMode]=useState<'old'|'new'>('old'),[draft,setDraft]=useState<Draft>(initial),[review,setReview]=useState<Review|null>(null),[confirmed,setConfirmed]=useState(false),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[pending,setPending]=useState<Pending|null>(null),[created,setCreated]=useState<PatientEligibility|null>(null),[notice,setNotice]=useState('');
 const inFlight=useRef(false),alive=useRef(true);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const allowed=access.can('apt.appointment.create');
 const begin=()=>{if(inFlight.current||disabled||!allowed)return false;inFlight.current=true;setBusy(true);onBusyChange(true);setError('');return true;};
 const end=()=>{inFlight.current=false;if(alive.current){setBusy(false);onBusyChange(false);}};
 const setField=<K extends keyof Draft,>(k:K,v:Draft[K])=>{setDraft(d=>({...d,[k]:v}));setReview(null);setConfirmed(false);setReason('');setError('');};
 const switchMode=(m:'old'|'new')=>{if(busy||pending||created)return;setMode(m);onChange(null);setReview(null);setConfirmed(false);setReason('');setError('');setNotice('');};
 const useExisting=async(id:string,createdResult?:PatientEligibility)=>{
  const selected=await checkBookingEligibility(id);
  if(selected.patientId!==id)throw Error('Hồ sơ xác minh không khớp.');
  if(alive.current){setPending(null);setCreated(null);setDraft(initial);setReview(null);setConfirmed(false);setReason('');setMode('old');onChange(selected);setNotice(createdResult?`Đã tạo hồ sơ ${createdResult.patientCode}. Chọn thời gian và dịch vụ để đặt lịch. Nếu đặt lịch thất bại, hồ sơ vẫn được lưu.`:'Đã chọn hồ sơ hiện có, không tạo hồ sơ mới.');}
 };
 const inspect=async()=>{
  const invalid=validate(draft);if(invalid){setError(invalid);return;}if(!begin())return;
  setReview(null);setConfirmed(false);setReason('');
  try{const d=(await authenticatedGateway.post<{data:Review}>('/auth/patients/duplicate-check',payload(draft))).data.data;if(!isReview(d))throw Error('Phản hồi kiểm tra hồ sơ không hợp lệ.');if(alive.current)setReview(d);}catch(e){if(alive.current)setError(appointmentError(e));}finally{end();}
 };
 const submit=async()=>{
  if(!pending&&(!review||review.level==='BLOCK'||(review.level!=='CLEAR'&&(!confirmed||reason.trim().length<10||reason.trim().length>500))))return;
  if(!begin())return;
  try{
   const request=pending??{key:crypto.randomUUID(),body:{patient:payload(draft),reviewToken:review!.token,confirmedDifferentPerson:review!.level!=='CLEAR',reason:review!.level==='CLEAR'?null:reason.trim()}};
   setPending(request);
   let result:PatientEligibility;
   try{result=(await authenticatedGateway.post<{data:PatientEligibility;replayed:boolean}>('/auth/patients',request.body,{headers:{'Idempotency-Key':request.key}})).data.data;if(!result||!/^[a-f0-9]{24}$/.test(result.patientId)||typeof result.patientCode!=='string'||typeof result.fullName!=='string'||!Number.isSafeInteger(result.patientVersion))throw Error('Phản hồi tạo hồ sơ không hợp lệ.');}
   catch(e){
    if(!alive.current)return;
    if(axios.isAxiosError(e)){
     const response=e.response,serverReview=response?.data?.error?.review,code=response?.data?.error?.code;
     if(isReview(serverReview)){setPending(null);setReview(serverReview);setConfirmed(false);setReason('');setError(appointmentError(e));return;}
     if(response&&[400,403,415].includes(response.status)){setPending(null);setReview(null);setConfirmed(false);setReason('');setError(appointmentError(e));return;}
     if(code==='IDEMPOTENCY_CONFLICT'||code==='PATIENT_NOT_BOOKABLE'){setPending(null);setReview(null);setConfirmed(false);setReason('');setError(appointmentError(e));return;}
    }
    setError(appointmentError(e)+' Chưa xác nhận được kết quả. Hãy thử lại đúng yêu cầu này; không tạo hồ sơ khác.');return;
   }
   if(!alive.current)return;
   setPending(null);setCreated(result);
   try{await useExisting(result.patientId,result);}catch(e){if(alive.current)setError('Hồ sơ '+result.patientCode+' đã được lưu, nhưng chưa xác minh được điều kiện đặt lịch. '+appointmentError(e));}
  }catch(e){if(alive.current)setError(appointmentError(e));}finally{end();}
 };
 const choose=async(id:string)=>{if(!begin())return;try{await useExisting(id);}catch(e){if(alive.current)setError(appointmentError(e));}finally{end();}};
 const retryEligibility=async()=>{if(!created||!begin())return;try{await useExisting(created.patientId,created);}catch(e){if(alive.current)setError(appointmentError(e));}finally{end();}};
 const frozen=disabled||busy||!!pending||!!created;
 return <div className="space-y-3" onKeyDown={e=>{if(mode==='new'&&e.key==='Enter'&&(e.target instanceof HTMLInputElement||e.target instanceof HTMLSelectElement))e.preventDefault();}}>
  {!patient&&allowed&&<div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-100 p-1" role="group" aria-label="Loại hồ sơ bệnh nhân"><button type="button" className={mode==='old'?'btn-primary':'btn-ghost'} aria-pressed={mode==='old'} disabled={frozen} onClick={()=>switchMode('old')}><Search size={16}/> Bệnh nhân cũ</button><button type="button" className={mode==='new'?'btn-primary':'btn-ghost'} aria-pressed={mode==='new'} disabled={frozen} onClick={()=>switchMode('new')}><UserPlus size={16}/> Bệnh nhân mới</button></div>}
  {(patient||mode==='old')?<><BookingPatientPicker patient={patient} disabled={disabled||busy} onChange={v=>{onChange(v);if(!v)setNotice('');}}/>{notice&&<p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}</>:<>
   <p className="text-sm text-slate-600">Chỉ tạo hồ sơ khám bệnh, không tạo tài khoản đăng nhập. Hãy đối chiếu danh tính để tránh hồ sơ trùng lặp.</p>
   <fieldset disabled={frozen} className="space-y-3">
    <label className="block text-sm">Họ và tên *<input className="field mt-1 w-full" value={draft.fullName} maxLength={200} onChange={e=>setField('fullName',e.target.value)} autoComplete="off"/></label>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><label className="block text-sm">Ngày sinh *<input type="date" className="field mt-1 w-full" min="1900-01-01" max={localToday()} value={draft.dateOfBirth} onChange={e=>setField('dateOfBirth',e.target.value)}/></label><label className="block text-sm">Giới tính *<select className="field mt-1 w-full" value={draft.sex} onChange={e=>setField('sex',e.target.value as Sex)}>{Object.entries(sexLabels).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label></div>
    <label className="block text-sm">Số điện thoại liên hệ *<input type="tel" className="field mt-1 w-full" value={draft.phone} maxLength={40} onChange={e=>setField('phone',e.target.value)} placeholder="0901234567 hoặc +84901234567" autoComplete="off"/></label>
    <label className="block text-sm">Email (không bắt buộc)<input type="text" inputMode="email" className="field mt-1 w-full" maxLength={254} value={draft.email} onChange={e=>setField('email',e.target.value)} autoComplete="off"/></label>
    <label className="block text-sm">Địa chỉ (không bắt buộc)<input className="field mt-1 w-full" maxLength={500} value={draft.address} onChange={e=>setField('address',e.target.value)}/></label>
   </fieldset>
   {!created&&!pending&&<button type="button" className="btn-soft" disabled={frozen||!allowed} onClick={()=>void inspect()}><Search size={16}/> {busy?'Đang xử lý…':'Kiểm tra trùng hồ sơ'}</button>}
   {review&&!created&&<section className={`rounded-lg border p-3 space-y-3 ${review.level==='CLEAR'?'border-emerald-200 bg-emerald-50':review.level==='BLOCK'?'border-rose-200 bg-rose-50':'border-amber-200 bg-amber-50'}`}>
    {review.level==='CLEAR'?<p role="status" className="flex items-center gap-2 text-sm font-medium text-emerald-800"><CheckCircle2 size={18}/> Không phát hiện hồ sơ tương ứng theo tiêu chí hiện tại.</p>:<><div role="alert" className="text-sm font-semibold flex items-center gap-2"><AlertTriangle size={18}/> {review.level==='BLOCK'?'Chặn tạo hồ sơ mới':review.level==='REVIEW'?'Phát hiện hồ sơ có khả năng trùng':'Thông tin liên hệ đã được sử dụng'} ({review.matches.length}{review.overflow?'+':''} hồ sơ)</div>
     <p className="text-sm">{review.overflow?'Có quá nhiều kết quả để đối chiếu an toàn. Hãy tìm hồ sơ cũ hoặc liên hệ quản trị viên.':review.level==='BLOCK'?'Thông tin định danh khớp mạnh hoặc hồ sơ tương ứng không còn hoạt động. Chọn hồ sơ đang hoạt động đúng người bệnh, hoặc liên hệ quản trị viên để đối chiếu.':review.level==='REVIEW'?'Đối chiếu họ tên, ngày sinh và liên hệ trước khi chọn hồ sơ. Chỉ tiếp tục nếu chắc chắn đây là người khác.':'Nhiều người trong gia đình có thể dùng chung số điện thoại/email. Đối chiếu danh tính trước khi xác nhận.'}</p>
     <div className="space-y-2 max-h-80 overflow-y-auto">{review.matches.map(m=><article key={m.patientId} className="rounded-lg border border-slate-200 bg-white p-3 text-sm space-y-1"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{m.fullName} · {m.patientCode}</strong><span className={m.level==='BLOCK'?'text-rose-700':'text-amber-800'}>{levelLabels[m.level]}</span></div><p>Ngày sinh: {m.dateOfBirth?m.dateOfBirth.split('-').reverse().join('/'):'—'} · {sexLabels[m.sex]??m.sex} · SĐT: {m.phoneHint??'—'}</p><p>Trạng thái: {statusLabels[m.status]??m.status}</p><ul className="list-disc pl-5 text-xs text-slate-700">{m.reasons.map(r=><li key={r}>{reasonLabels[r]??r}</li>)}</ul>{m.selectable?<button type="button" className="btn-soft mt-2" disabled={frozen} onClick={()=>void choose(m.patientId)}>Sử dụng hồ sơ này</button>:<p className="text-xs text-slate-600">{m.mergedIntoId&&/^[a-f0-9]{24}$/.test(m.mergedIntoId)?<>Đã hợp nhất. <button type="button" className="btn-soft" disabled={frozen} onClick={()=>void choose(m.mergedIntoId!)}>Kiểm tra hồ sơ đích</button></>:'Không được đặt lịch trực tiếp bằng hồ sơ này.'}</p>}</article>)}</div>
     {review.level!=='BLOCK'&&!pending&&<fieldset disabled={frozen} className="space-y-2"><label className="flex gap-2 items-start text-sm"><input type="checkbox" className="mt-1" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Tôi đã đối chiếu và xác nhận đây là bệnh nhân khác.</label><label className="block text-sm">Lý do tạo hồ sơ riêng (10–500 ký tự, không nhập thông tin nhạy cảm)<input className="field mt-1 w-full" maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label></fieldset>}
    </>}
    {!pending&&<button type="button" className="btn-primary" disabled={frozen||!allowed||review.level==='BLOCK'||(review.level!=='CLEAR'&&(!confirmed||reason.trim().length<10||reason.trim().length>500))} onClick={()=>void submit()}>{review.level==='CLEAR'?'Tạo hồ sơ bệnh nhân':'Xác nhận tạo hồ sơ riêng'}</button>}
   </section>}
   {pending&&<div className="rounded-lg border border-amber-200 p-3 space-y-2"><p className="text-sm">Giữ nguyên thông tin cho đến khi biết kết quả tạo hồ sơ. Nếu đóng cửa sổ, hãy tìm lại hồ sơ theo thông tin đã nhập trước khi tạo mới.</p><button type="button" className="btn-primary" disabled={busy||disabled} onClick={()=>void submit()}>Thử lại cùng yêu cầu</button></div>}
   {created&&<div className="rounded-lg bg-emerald-50 p-3 space-y-2"><p className="text-sm">Đã lưu hồ sơ {created.patientCode}. Không cần tạo lại.</p><button type="button" className="btn-soft" disabled={busy||disabled} onClick={()=>void retryEligibility()}>Thử lại xác minh đặt lịch</button></div>}
   {error&&<p role="alert" className="text-sm text-rose-700">{error}</p>}
  </>}
 </div>;
}
