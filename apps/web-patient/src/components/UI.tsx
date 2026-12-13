import type {ReactNode} from 'react';
import {LoaderCircle,AlertCircle,HeartPulse} from 'lucide-react';
import {readable} from '../lib/gateway';
export function ErrorBox({error}:{error:unknown}){return error?<div className="error flex gap-2 items-start" role="alert"><AlertCircle size={18} className="shrink-0"/><span>{readable(error)}</span></div>:null;}
export function Loading(){return <p className="muted flex gap-2 items-center py-4" role="status"><LoaderCircle size={18} className="animate-spin"/> Đang tải dữ liệu…</p>;}
export function Empty({children}:{children:ReactNode}){return <div className="text-center text-slate-500 py-9 border border-dashed rounded-xl">{children}</div>;}
export function Heading({title,description}:{title:string;description?:string}){return <div className="mb-5"><div className="flex items-center gap-2 text-brand-700 text-xs uppercase font-semibold tracking-wider mb-2"><HeartPulse size={16}/> SHMS Healthcare</div><h1 className="text-2xl md:text-3xl font-bold text-slate-900">{title}</h1>{description&&<p className="muted mt-2">{description}</p>}</div>;}
export function Field({label,children}:{label:string;children:ReactNode}){return <label className="label"><span>{label}</span>{children}</label>;}
