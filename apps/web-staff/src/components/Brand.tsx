// [WEB-STAFF-LOGIN: ADD] Shared SHMS brand.
import { Plus } from 'lucide-react';

export function Brand({light=false}:{light?:boolean}) {
  return <div className="flex items-center gap-3">
    <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl shadow-lg ${light?'bg-white text-[#0e837f] shadow-teal-950/20':'bg-[#087f80] text-white shadow-teal-900/15'}`}>
      <Plus size={29} strokeWidth={3.2}/>
    </span>
    <span className="flex flex-col leading-tight">
      <span className={`text-lg font-extrabold tracking-[-0.04em] ${light?'text-white':'text-[#12394b]'}`}>SHMS<span className={light?'text-[#94ebe0]':'text-tealbrand'}>.</span></span>
      <span className={`mt-0.5 text-[10px] font-semibold uppercase tracking-[0.24em] ${light?'text-emerald-100/70':'text-[#718996]'}`}>STAFF PORTAL</span>
    </span>
  </div>;
}
