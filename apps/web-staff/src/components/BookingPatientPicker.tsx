import { useEffect, useRef, useState } from 'react';
import { highlightParts } from './booking-patient-highlight';
import { Search, CheckCircle2 } from 'lucide-react';
import { appointmentError, checkBookingEligibility, searchBookingPatients, type BookingPatientSearchItem, type PatientEligibility } from '../features/appointments-api';

function Highlight({value,query,phone=false}:{value:string;query:string;phone?:boolean}) {
  return <>{highlightParts(value,query,phone).map((part,i)=>part.matched?<mark key={i} className="rounded-sm bg-amber-100 text-amber-900 font-semibold">{part.text}</mark>:<span key={i}>{part.text}</span>)}</>;
}

export function BookingPatientPicker({patient,onChange,disabled}:{patient:PatientEligibility|null;onChange:(value:PatientEligibility|null)=>void;disabled:boolean}) {
  const [query,setQuery]=useState('');
  const [rows,setRows]=useState<BookingPatientSearchItem[]>([]);
  const [more,setMore]=useState(false);
  const [searched,setSearched]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const epoch=useRef(0);
  const locked=useRef(false);
  const [selecting,setSelecting]=useState(false);
  const [composing,setComposing]=useState(false);
  const term=query.trim();
  useEffect(()=>()=>{epoch.current++;},[]);
  function reset(value:string) {
    epoch.current++; locked.current=false;setSelecting(false);setQuery(value);setRows([]);setMore(false);setSearched(false);setBusy(false);setError('');onChange(null);
  }
  // Debounce each input change. Never let an older response replace a newer query.
  useEffect(()=>{
    if(disabled||patient||composing||term.length<2||!/[\p{L}\p{N}]/u.test(term))return;
    const current=++epoch.current;
    const timer=setTimeout(async()=>{
      if(epoch.current!==current)return;
      setBusy(true);setError('');
      try {
        const result=await searchBookingPatients(term);
        if(epoch.current===current){setRows(result.items);setMore(result.hasMore);setSearched(true);}
      }catch(e){if(epoch.current===current)setError(appointmentError(e));}
      finally{if(epoch.current===current)setBusy(false);}
    },350);
    return ()=>{clearTimeout(timer);if(epoch.current===current)epoch.current++;};
  },[query,term,disabled,patient,composing]);
  async function select(row:BookingPatientSearchItem) {
    if(disabled||locked.current)return;
    const current=++epoch.current;locked.current=true;setSelecting(true);setBusy(true);setError('');
    try {
      const verified=await checkBookingEligibility(row.patientId);
      if(verified.patientId!==row.patientId)throw new Error('Hồ sơ xác minh không khớp.');
      if(epoch.current===current){onChange(verified);setRows([]);setMore(false);setSearched(false);}
    }catch(e){if(epoch.current===current)setError(appointmentError(e));}
    finally{if(epoch.current===current){locked.current=false;setSelecting(false);setBusy(false);}}
  }
  return <div className="space-y-3">
    {!patient&&<>
      <label htmlFor="booking-patient-search" className="block text-sm font-medium">Tìm bệnh nhân cũ</label>
      <div className="relative">
        <Search size={17} className="absolute left-3 top-3 text-slate-400 pointer-events-none"/>
        <input id="booking-patient-search" className="field w-full !pl-10" value={query} disabled={disabled||selecting} maxLength={100} placeholder="Số điện thoại, họ tên, mã hoặc ID bệnh nhân" onCompositionStart={()=>{epoch.current++;setComposing(true);setRows([]);setMore(false);setSearched(false);setBusy(false);setError('');}} onCompositionEnd={e=>{reset(e.currentTarget.value);setComposing(false);}} onChange={e=>reset(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}/>
      </div>
      <p className="text-xs text-slate-500">Nhập ít nhất 2 ký tự bất kỳ trong họ tên, số điện thoại, mã hoặc ID. Kết quả tự cập nhật khi nhập.</p>
      {busy&&<p role="status" className="text-sm text-slate-500">{selecting?'Đang xác minh hồ sơ...':'Đang tìm kiếm...'}</p>}
      {searched&&rows.length===0&&<p role="status" className="text-sm text-slate-500">Không tìm thấy bệnh nhân đang hoạt động phù hợp trong cơ sở.</p>}
      {rows.length>0&&<div className="border rounded-lg overflow-hidden">
        <div className="bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600">Kết quả tìm kiếm ({rows.length}{more?'+':''})</div>
        <div className="max-h-64 overflow-y-auto divide-y">{rows.map(row=><div key={row.patientId} className="p-3 flex items-center gap-3">
          <div className="flex-1 min-w-0"><div className="font-semibold text-sm break-words"><Highlight value={row.fullName} query={term}/></div><div className="text-xs text-slate-600"><Highlight value={row.patientCode} query={term}/>{row.dateOfBirth?' · '+row.dateOfBirth.split('-').reverse().join('/'):''}{row.phoneHint&&<> · SĐT <Highlight value={row.phoneHint} query={term} phone/></>}</div><div className="text-xs text-slate-500 break-all">ID: <Highlight value={row.patientId} query={term}/></div></div>
          <button type="button" className="btn-soft" disabled={disabled||busy} aria-label={`Chọn ${row.fullName} (${row.patientCode})`} onClick={()=>void select(row)}>Chọn</button>
        </div>)}</div>
        {more&&<p className="p-2 text-xs text-amber-700">Còn kết quả khác. Nhập thêm họ tên hoặc số điện thoại để thu hẹp.</p>}
      </div>}
    </>}
    {patient&&<div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm flex items-start gap-3">
      <div className="flex-1 min-w-0"><div className="flex items-center gap-2 text-emerald-700 font-semibold"><CheckCircle2 size={16}/> Hồ sơ đủ điều kiện đặt lịch</div><p className="mt-2 font-semibold">{patient.fullName}</p><p className="text-xs mt-1">Mã bệnh nhân: {patient.patientCode}</p><p className="text-xs break-all">ID: {patient.patientId}</p></div>
      <button type="button" className="btn-soft" disabled={disabled} onClick={()=>reset('')}>Đổi bệnh nhân</button>
    </div>}
    {error&&<p role="alert" className="text-sm text-rose-700">{error}</p>}
  </div>;
}
