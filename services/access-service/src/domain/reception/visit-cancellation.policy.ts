/** Only pre-clinical cancellation; no implicit financial compensation. */
export type CancellationCommand={operationId:string;expectedVersion:number;reason:string};
export const CANCELLATION_SERVICES=['S3','S4','S5','S6'] as const;
export type CancellationService=typeof CANCELLATION_SERVICES[number];
export type CancellationIdentity={operationId:string;facilityId:string;visitId:string;expectedVersion:number};
export type CancellationAction='probe'|'acquire'|'inspect'|'release'|'seal';
export type CancellationState='PREPARING'|'COMMITTED'|'ABORTED';
export type CancellationResult={visitId:string;status:'CANCELLED';version:number;cancelledAt:string;reason:string;replayed:boolean;cleanupPending:boolean};
export const validVersion=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<=2147483646;
export function parseCancellationCommand(raw:unknown):CancellationCommand{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('INVALID_CANCELLATION_COMMAND');
 const b=raw as Record<string,unknown>;
 if(Object.keys(b).length!==3||typeof b.operationId!=='string'||!/^[a-f0-9]{32}$/.test(b.operationId)||!validVersion(b.expectedVersion)||typeof b.reason!=='string'||/[\x00-\x1f\x7f]/.test(b.reason)||b.reason.trim().length<3||b.reason.trim().length>500)throw Error('INVALID_CANCELLATION_COMMAND');
 return {operationId:b.operationId,expectedVersion:b.expectedVersion,reason:b.reason.trim()};
}
export function visitMayCancel(v:{status:string;mode:string;version:number;clinicallyCompletedAt?:unknown;closedAt?:unknown;cancelledAt?:unknown;cancelReason?:unknown;clinicalCompletion?:unknown},expectedVersion:number){
 return ['CHECKED_IN','WAITING'].includes(v.status)&&v.mode==='IN_PERSON'&&validVersion(v.version)&&v.version===expectedVersion&&[v.clinicallyCompletedAt,v.closedAt,v.cancelledAt,v.cancelReason,v.clinicalCompletion].every(x=>x==null);
}
export type QueueEvidence={status:string;active:boolean;serving:boolean;version:number;inServiceAt?:unknown;completedAt?:unknown;absentAt?:unknown;calledAt?:unknown;callCount:number};
export function queueMayCancel(visitStatus:string,rows:readonly QueueEvidence[]){
 if(!['CHECKED_IN','WAITING'].includes(visitStatus)||rows.length>100)return false;
 if(!rows.every(q=>validVersion(q.version)&&q.inServiceAt==null&&q.completedAt==null&&Number.isSafeInteger(q.callCount)&&q.callCount>=0&&(
  q.status==='WAITING'&&q.active===true&&q.serving===false&&q.calledAt==null&&q.absentAt==null&&q.callCount===0||
  q.status==='CALLED'&&q.active===true&&q.serving===true&&q.calledAt instanceof Date&&Number.isFinite(+q.calledAt)&&q.absentAt==null&&q.callCount>=1||
  q.status==='ABSENT'&&q.active===false&&q.serving===false&&q.calledAt instanceof Date&&Number.isFinite(+q.calledAt)&&q.absentAt instanceof Date&&Number.isFinite(+q.absentAt)&&+q.absentAt>=+q.calledAt&&q.callCount>=1)))return false;
 const active=rows.filter(q=>q.active);return visitStatus==='WAITING'?active.length===1:active.length===0;
}
export function evidenceClear(rows:readonly {service:string;blockers:readonly string[]}[]){return rows.length===CANCELLATION_SERVICES.length&&CANCELLATION_SERVICES.every(s=>rows.filter(r=>r.service===s&&Array.isArray(r.blockers)&&r.blockers.length===0).length===1);}
export const terminal=(s:CancellationState)=>s==='ABORTED'||s==='COMMITTED';
export function stale(s:CancellationState,started:number,now:number){return s==='PREPARING'&&Number.isFinite(started)&&Number.isFinite(now)&&now-started>=120000;}
