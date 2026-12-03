import {useId,useState,type ReactNode} from 'react';
import {useQuery} from '@tanstack/react-query';
import {Link,useLocation,type LinkProps} from 'react-router-dom';
import {Search,ChevronRight,Info,AlertTriangle,CheckCircle2} from 'lucide-react';
import {useStaffAccess} from '../lib/staff-access';
import {getReceptionVisits} from '../features/reception-api';
import {foldWorkspaceText,visitStatusLabel,todayInVietnam} from '../features/workspace-ux-policy';

export function WorkHint({children,tone='info'}:{children:ReactNode;tone?:'info'|'warning'|'success'}){
 const Icon=tone==='warning'?AlertTriangle:tone==='success'?CheckCircle2:Info;
 return <div className={'work-hint work-hint-'+tone}><Icon size={18} aria-hidden="true" className="shrink-0"/><div className="min-w-0">{children}</div></div>;
}
export function WorkSteps({steps,current}:{steps:readonly string[];current:number}){
 return <ol className="work-steps" aria-label="Các bước nghiệp vụ">{steps.map((step,index)=><li key={step} aria-current={index===current?'step':undefined}><span className="work-step-number">{index+1}</span><span>{step}</span>{index===current&&<span className="sr-only"> – bước hiện tại</span>}</li>)}</ol>;
}
// Search only the existing authorized S2 list for an explicitly chosen day.
// Selection fills the ID; it never issues a mutation or changes the user's existing filters automatically.
export function VisitLookup({value,onPick,disabled=false}:{value:string;onPick:(id:string)=>void;disabled?:boolean}){
 const access=useStaffAccess(),uid=useId();const [expanded,setExpanded]=useState(false),[day,setDay]=useState(todayInVietnam),[search,setSearch]=useState('');
 const canRead=access.can('vis.visit.read');
 const q=useQuery({queryKey:['workspace-ux','visit-lookup',access.staffId,day],queryFn:()=>getReceptionVisits(day),enabled:expanded&&canRead&&/^\d{4}-\d{2}-\d{2}$/.test(day),retry:false,staleTime:0});
 if(!canRead)return null;
 const needle=foldWorkspaceText(search);const rows=(q.data??[]).filter(v=>foldWorkspaceText([v.patientSnapshot.fullName,v.patientSnapshot.patientCode,v.visitCode].join(' ')).includes(needle));
 return <div className="work-lookup"><button type="button" className="btn-soft" disabled={disabled} aria-expanded={expanded} aria-controls={uid} onClick={()=>setExpanded(x=>!x)}><Search size={16} aria-hidden="true"/>{expanded?'Đóng tra cứu bệnh nhân':'Tra cứu bệnh nhân theo ngày'}</button>
 {expanded&&<div id={uid} className="mt-3 space-y-3"><div className="grid sm:grid-cols-2 gap-3"><label className="block"><span className="field-label">Ngày khám</span><input type="date" className="field" value={day} disabled={disabled} onChange={e=>{setDay(e.target.value)}}/></label><label className="block"><span className="field-label">Tên / mã bệnh nhân / mã lượt</span><input className="field" value={search} disabled={disabled} onChange={e=>setSearch(e.target.value)}/></label></div>
 {q.isError?<p role="alert">Không tải được danh sách lượt khám. <button type="button" className="btn-soft" disabled={disabled||q.isFetching} onClick={()=>void q.refetch()}>Thử lại</button></p>:q.isFetching?<p role="status">Đang tải danh sách…</p>:q.isSuccess&&<><p className="muted" role="status">{rows.length} lượt phù hợp trong danh sách được phép đọc.</p><div className="max-h-64 overflow-y-auto space-y-1">{rows.map(v=><button type="button" key={v.id} aria-pressed={value===v.id} className="work-choice" disabled={disabled||q.isFetching} onClick={()=>{onPick(v.id)}}><span className="min-w-0"><b>{v.patientSnapshot.fullName}</b><span className="block text-xs text-slate-600">{v.patientSnapshot.patientCode} · {v.visitCode} · {visitStatusLabel(v.status)}</span></span><ChevronRight size={16} aria-hidden="true"/></button>)}</div></>}
 </div>}</div>;
}
// Keep the legacy ID control as a fallback. A select is only populated from already-authorized references.
export function ReferenceChoice({label,options,value,onChange,disabled=false}:{label:string;options:readonly {id:string;label:string}[];value:string;onChange:(id:string)=>void;disabled?:boolean}){
 const unique=[...new Map(options.map(x=>[x.id,x])).values()];const id=useId();
 if(!unique.length)return null;
 return <div><label htmlFor={id} className="field-label">{label}</label><select id={id} className="field" value={unique.some(x=>x.id===value)?value:''} disabled={disabled} onChange={e=>onChange(e.target.value)}><option value="">Chọn từ danh mục</option>{unique.map(x=><option key={x.id} value={x.id}>{x.label}</option>)}</select></div>;
}

// Route visibility must use the same IAM policy as the global sidebar.
export function AuthorizedLink({to,...props}:LinkProps){
 const access=useStaffAccess(),location=useLocation();
 const target=typeof to==='string'?to.split(/[?#]/,1)[0]:to.pathname;
 if(!target||!access.canOpen(target))return null;
 return <Link {...props} to={to} aria-current={location.pathname===target?'page':undefined}/>;
}
