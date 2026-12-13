export class NursingDashboardError extends Error{constructor(readonly status:number,readonly code:string,message:string){super(message);}}
export const unavailable=()=>new NursingDashboardError(503,'NURSING_DASHBOARD_UNAVAILABLE','Chưa thể đọc tổng quan điều dưỡng.');
const id=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v);
export type NurseScope={accountId:string;staffId:string;facilityId:string};
export function nurseScope(v:unknown):NurseScope{if(!v||typeof v!=='object'||Array.isArray(v))throw unavailable();const a=v as Record<string,unknown>;if(a.contractVersion!==1||a.allowed!==true||a.permission!=='cln.nursing.read'||a.jobType!=='NURSE'||!id(a.accountId)||!id(a.staffId)||!id(a.facilityId)||a.departmentId!==undefined)throw new NursingDashboardError(403,'FORBIDDEN','Không có quyền xem tổng quan điều dưỡng');return{accountId:a.accountId,staffId:a.staffId,facilityId:a.facilityId};}
export const sameNurse=(a:NurseScope,b:NurseScope)=>a.accountId===b.accountId&&a.staffId===b.staffId&&a.facilityId===b.facilityId;
export function nursingDay(now:number){const date=new Date(now+25200000).toISOString().slice(0,10);const from=new Date(date+'T00:00:00+07:00');return{date,from,to:new Date(+from+86400000)};}
