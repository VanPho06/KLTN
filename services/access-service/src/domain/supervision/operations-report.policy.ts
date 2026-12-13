export const DAY=86400000, VN=7*3600000, MAX_ROWS=10000, MAX_QUEUE_ROWS=30000;
export type Scope='FACILITY'|'DEPARTMENT'|'RECEPTION'|'SELF'|'NURSING';
export const SCOPES:readonly Scope[]=['FACILITY','DEPARTMENT','RECEPTION','SELF','NURSING'];
export const id=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{24}$/.test(x);
export const vnDay=(ms:number)=>new Date(ms+VN).toISOString().slice(0,10);
export class ReportError extends Error{constructor(readonly status:number,readonly code:string,message:string){super(message);}}
export const invalid=()=>new ReportError(400,'INVALID_REPORT_QUERY','Khoảng ngày hoặc bộ lọc báo cáo không hợp lệ.');
export const forbidden=()=>new ReportError(403,'FORBIDDEN','Không có quyền xem phạm vi báo cáo này.');
export const inconsistent=()=>new ReportError(503,'REPORT_DATA_INCONSISTENT','Dữ liệu báo cáo cần đối soát. Không thể hiển thị số liệu.');
export const tooLarge=()=>new ReportError(422,'REPORT_TOO_LARGE','Dữ liệu vượt giới hạn báo cáo; hãy thu hẹp khoảng ngày hoặc bộ lọc.');
const day=(s:unknown)=>{if(typeof s!=='string'||!/^20\d{2}-\d{2}-\d{2}$/.test(s))throw invalid();const n=Date.parse(s+'T00:00:00.000Z');if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,10)!==s)throw invalid();return n;};
export type ReportQuery={scope:Scope;start:string;end:string;from:Date;to:Date;departmentId?:string;doctorId?:string;specialtyId?:string};
export function parseReport(raw:unknown,now=Date.now()):ReportQuery{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw invalid();const q=raw as Record<string,unknown>;
 if(Object.keys(q).some(k=>!['scope','start','end','departmentId','doctorId','specialtyId'].includes(k))||!SCOPES.includes(q.scope as Scope))throw invalid();
 const scope=q.scope as Scope,a=day(q.start),b=day(q.end);if(a>b||b-a+DAY>92*DAY)throw invalid();
 for(const k of ['departmentId','doctorId','specialtyId'] as const)if(q[k]!==undefined&&!id(q[k]))throw invalid();
 if(scope==='DEPARTMENT'&&!q.departmentId)throw invalid();
 if(['RECEPTION','SELF','NURSING'].includes(scope)&&(q.start!==vnDay(now)||q.end!==q.start||q.departmentId!==undefined||q.doctorId!==undefined||q.specialtyId!==undefined))throw invalid();
 return {scope,start:q.start as string,end:q.end as string,from:new Date(a-VN),to:new Date(b+DAY-VN),...(q.departmentId?{departmentId:q.departmentId as string}:{}),...(q.doctorId?{doctorId:q.doctorId as string}:{}),...(q.specialtyId?{specialtyId:q.specialtyId as string}:{})};
}
export type ReportActor={accountId:string;staffId:string;facilityId:string;jobType?:string};
export function checkActor(q:ReportQuery,a:ReportActor){
 if(!id(a.accountId)||!id(a.staffId)||!id(a.facilityId))throw forbidden();
 const roles:Record<Scope,readonly string[]>={FACILITY:['MANAGER','RECEPTIONIST'],DEPARTMENT:['DOCTOR'],RECEPTION:['RECEPTIONIST'],SELF:['DOCTOR'],NURSING:['NURSE']};
 if(!roles[q.scope].includes(a.jobType??''))throw forbidden();
}
export const readsAppointments=(q:ReportQuery)=>q.scope!=='NURSING'&&q.scope!=='DEPARTMENT'&&!q.departmentId;
export const readsSlots=(q:ReportQuery)=>q.scope==='FACILITY'&&!q.departmentId;
export const readsDetails=(q:ReportQuery)=>q.scope==='FACILITY'||q.scope==='DEPARTMENT';
export const APT=['REQUESTED','CONFIRMED','CHECKED_IN','COMPLETED','CANCELLED','NO_SHOW','RESCHEDULED'] as const;
export const VIS=['CHECKED_IN','WAITING','IN_EXAMINATION','WAITING_RESULTS','CLINICALLY_COMPLETED','CLOSED','CANCELLED'] as const;
export const SLOT=['OPEN','FULL','BLOCKED','CLOSED'] as const;
export type AppointmentRow={status:string;day:string;doctorId:string;specialtyId:string};
export type VisitRow={id:string;patientId:string;doctorId:string;specialtyId:string;departmentId:string;status:string;day:string;checkedInAt:number;clinicallyCompletedAt:number|null};
export type SlotRow={status:string;capacity:number;reservedCount:number};
export type StartRow={visitId:string;patientId:string;doctorId:string;day:string;inServiceAt:number;completedAt?:number|null;status?:string};
export type Group={id:string;count:number;name?:string};
const sum=(x:Record<string,number>)=>Object.values(x).reduce((a,b)=>a+b,0);
const counts=(statuses:readonly string[],rows:readonly {status:string}[])=>{const r:Record<string,number>=Object.fromEntries(statuses.map(s=>[s,0]));for(const row of rows){if(!Object.hasOwn(r,row.status))throw inconsistent();r[row.status]!++;}return r;};
export const ratio=(n:number,d:number)=>d===0?null:Math.round(n/d*10000)/100;
export const average=(sumMs:number,n:number)=>n===0?null:Math.round(sumMs/n/6000)/10;
function group(rows:readonly VisitRow[],key:'doctorId'|'specialtyId'|'departmentId'):Group[]{const m=new Map<string,number>();for(const r of rows){if(!id(r[key]))throw inconsistent();m.set(r[key],(m.get(r[key])??0)+1);}return [...m].map(([id,count])=>({id,count})).sort((a,b)=>b.count-a.count||a.id.localeCompare(b.id));}
export function summarize(q:ReportQuery,a:ReportActor,appointments:AppointmentRow[]|null,visits:VisitRow[],slots:SlotRow[]|null,starts:StartRow[],now:number){
 checkActor(q,a);if(!Number.isFinite(now)||visits.length>MAX_ROWS||(appointments?.length??0)>MAX_ROWS||(slots?.length??0)>MAX_ROWS||starts.length>MAX_QUEUE_ROWS)throw tooLarge();
 if((appointments!==null)!==readsAppointments(q)||(slots!==null)!==readsSlots(q))throw inconsistent();
 const scopeDoctor=q.scope==='SELF'?a.staffId:q.doctorId, scopeDept=q.departmentId;
 const dayOK=(d:string)=>d>=q.start&&d<=q.end&&/^20\d{2}-\d{2}-\d{2}$/.test(d);
 const vs=new Map<string,VisitRow>();for(const v of visits){if(!id(v.id)||!id(v.patientId)||!id(v.doctorId)||!id(v.specialtyId)||!id(v.departmentId)||vs.has(v.id)||!dayOK(v.day)||(scopeDoctor&&v.doctorId!==scopeDoctor)||(scopeDept&&v.departmentId!==scopeDept)||(q.specialtyId&&v.specialtyId!==q.specialtyId)||!Number.isFinite(v.checkedInAt))throw inconsistent();vs.set(v.id,v);}
 for(const ap of appointments??[]){if(!dayOK(ap.day)||!id(ap.doctorId)||!id(ap.specialtyId)||(scopeDoctor&&ap.doctorId!==scopeDoctor)||(q.specialtyId&&ap.specialtyId!==q.specialtyId))throw inconsistent();}
 const ac=appointments===null?null:counts(APT,appointments),vc=counts(VIS,visits),sc=slots===null?null:counts(SLOT,slots);
 const segments=new Map<string,StartRow[]>();const first=new Map<string,number>();for(const s of starts){const v=vs.get(s.visitId);if(!v||s.patientId!==v.patientId||s.doctorId!==v.doctorId||s.day!==v.day||!Number.isFinite(s.inServiceAt)||s.inServiceAt<v.checkedInAt||s.inServiceAt>now)throw inconsistent();if(s.completedAt!=null&&(!Number.isFinite(s.completedAt)||s.completedAt<s.inServiceAt||s.completedAt>now))throw inconsistent();const ss=segments.get(s.visitId)??[];ss.push(s);segments.set(s.visitId,ss);first.set(s.visitId,Math.min(first.get(s.visitId)??Infinity,s.inServiceAt));}
 let waitN=0,waitSum=0,elapsedN=0,elapsedSum=0;for(const v of visits){const f=first.get(v.id);if(f!==undefined&&v.status!=='CANCELLED'){waitN++;waitSum+=f-v.checkedInAt;if(['CLINICALLY_COMPLETED','CLOSED'].includes(v.status)&&v.clinicallyCompletedAt!==null){if(!Number.isFinite(v.clinicallyCompletedAt)||v.clinicallyCompletedAt<f||v.clinicallyCompletedAt>now)throw inconsistent();elapsedN++;elapsedSum+=v.clinicallyCompletedAt-f;}}}
 let roomN=0,roomSum=0;for(const v of visits){if(!['CLINICALLY_COMPLETED','CLOSED'].includes(v.status))continue;const ss=segments.get(v.id);if(!ss?.length)continue;const sorted=[...ss].sort((a,b)=>a.inServiceAt-b.inServiceAt);let last=-Infinity,total=0,valid=true;for(const s of sorted){if(s.status!=='DONE'||s.completedAt==null||s.inServiceAt<last){valid=false;break;}total+=s.completedAt-s.inServiceAt;last=s.completedAt;}if(valid){roomN++;roomSum+=total;}}
 let cap=0,res=0;for(const s of slots??[]){if(!Number.isInteger(s.capacity)||s.capacity<1||s.capacity>20||!Number.isInteger(s.reservedCount)||s.reservedCount<0||s.reservedCount>s.capacity||(s.status==='OPEN'&&s.reservedCount===s.capacity)||(s.status==='FULL'&&s.reservedCount!==s.capacity))throw inconsistent();cap+=s.capacity;res+=s.reservedCount;}
 const series=[];for(let ms=+q.from;ms<+q.to;ms+=DAY){const date=vnDay(ms);const av=appointments?.filter(x=>x.day===date);const vv=visits.filter(x=>x.day===date);series.push({date,appointments:av===undefined?null:av.length,visits:vv.length,completed:vv.filter(x=>x.status==='CLINICALLY_COMPLETED'||x.status==='CLOSED').length});}
 return {scope:q.scope,start:q.start,end:q.end,facilityId:a.facilityId,departmentId:q.departmentId??null,doctorId:scopeDoctor??null,specialtyId:q.specialtyId??null,observedAt:new Date(now).toISOString(),timeZone:'Asia/Ho_Chi_Minh',
 appointments:ac===null?null:{total:sum(ac),counts:ac,noShowRate:ratio(ac.NO_SHOW!,ac.NO_SHOW!+ac.CHECKED_IN!+ac.COMPLETED!),cancelRate:ratio(ac.CANCELLED!,sum(ac))},
 visits:{total:sum(vc),counts:vc,uniquePatients:new Set(visits.map(v=>v.patientId)).size,completed:vc.CLINICALLY_COMPLETED!+vc.CLOSED!},
 slots:sc===null?null:{total:sum(sc),counts:sc,capacity:cap,reserved:res,reservationRate:ratio(res,cap)},
 timing:readsDetails(q)?{waitingMinutes:average(waitSum,waitN),waitingSamples:waitN,elapsedMinutes:average(elapsedSum,elapsedN),elapsedSamples:elapsedN,roomServiceMinutes:average(roomSum,roomN),roomServiceSamples:roomN}:null,
 byDoctor:readsDetails(q)?group(visits,'doctorId'):[],bySpecialty:readsDetails(q)?group(visits,'specialtyId'):[],byDepartment:readsDetails(q)?group(visits,'departmentId'):[],series};
}
export type OperationsReport=ReturnType<typeof summarize>;
