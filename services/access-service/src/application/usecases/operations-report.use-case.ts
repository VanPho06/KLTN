import {checkActor,forbidden,parseReport,type ReportActor,type ReportQuery} from '../../domain/supervision/operations-report.policy.js';
import type {OperationsAuthority,OperationsRepository,OperationsDoctorDirectory,OperationsPermission} from '../ports/operations-report.port.js';
const permissions:Record<ReportQuery['scope'],OperationsPermission[]>={FACILITY:['vis.reception.overview','apt.appointment.read','apt.slot.read'],DEPARTMENT:['vis.department.overview'],RECEPTION:['apt.appointment.read','vis.visit.read'],SELF:['apt.appointment.read','vis.visit.read'],NURSING:['vis.visit.read']};
export class OperationsReportUseCase{
 constructor(private readonly auth:OperationsAuthority,private readonly repo:OperationsRepository,private readonly directory:OperationsDoctorDirectory,private readonly clock=()=>Date.now()){}
 private async actor(token:string,q:ReportQuery){let first:ReportActor|undefined;for(const p of permissions[q.scope]){const a=await this.auth.authorize(token,p,q.scope==='DEPARTMENT'?q.departmentId:undefined);checkActor(q,a);if(first&&(a.accountId!==first.accountId||a.staffId!==first.staffId||a.facilityId!==first.facilityId||a.jobType!==first.jobType))throw forbidden();first=a;}if(!first)throw forbidden();return first;}
 async execute(token:string,raw:unknown){const now=this.clock(),q=parseReport(raw,now),a=await this.actor(token,q),r=await this.repo.read(a,q,now);
  // Directory may omit inactive doctors; never invent a historical name. IDs only if directory unavailable.
  try{const rows=r.byDoctor;for(let i=0;i<Math.min(rows.length,200);i+=100){const ids=rows.slice(i,i+100).map(x=>x.id);const names=await this.directory.doctors(a.facilityId,ids);for(const n of names){const row=rows.find(x=>x.id===n.practitionerId);if(row&&ids.includes(n.practitionerId))row.name=n.fullName;}}}catch{/* reports remain usable with explicit ID fallback */}
  const current=await this.actor(token,q);if(current.accountId!==a.accountId||current.staffId!==a.staffId||current.facilityId!==a.facilityId||current.jobType!==a.jobType)throw forbidden();return r;
 }
}
