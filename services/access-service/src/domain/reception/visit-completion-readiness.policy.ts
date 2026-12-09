/** Pure S2-only completion evidence. Never authorizes a cross-service CLOSED write. */
export interface CompletionEvidence {
  status:string; mode:string; version:number; checkedInAt:number; signedAt:number|null;
  closedAt:number|null; cancelled:boolean; signedEvidence:boolean;
  queueCount:number; activeQueueCount:number; queueEvidence:boolean;
}
export function assessLocalCompletion(e:CompletionEvidence,now:number){
  const blockers:string[]=[];
  if(!['CLINICALLY_COMPLETED','CLOSED'].includes(e.status))blockers.push('VISIT_NOT_CLINICALLY_COMPLETED');
  if(e.mode!=='IN_PERSON'||!Number.isSafeInteger(e.version)||e.version<0||e.cancelled)blockers.push('VISIT_STATE_INVALID');
  if(!Number.isFinite(now)||!Number.isFinite(e.checkedInAt)||e.signedAt===null||!Number.isFinite(e.signedAt)||e.signedAt<e.checkedInAt||e.signedAt>now||!e.signedEvidence)blockers.push('CLINICAL_SIGNATURE_UNVERIFIED');
  if(e.status==='CLOSED'?(e.closedAt===null||!Number.isFinite(e.closedAt)||e.signedAt===null||e.closedAt<e.signedAt||e.closedAt>now):e.closedAt!==null)blockers.push('CLOSURE_MARKER_INVALID');
  if(!Number.isSafeInteger(e.queueCount)||e.queueCount<1||!e.queueEvidence)blockers.push('QUEUE_HISTORY_UNVERIFIED');
  if(!Number.isSafeInteger(e.activeQueueCount)||e.activeQueueCount!==0)blockers.push('QUEUE_ACTIVE');
  return {localReady:blockers.length===0,blockers,canClose:false as const,externalVerification:'NOT_ATTESTED' as const};
}
/** Manual COMPLETE_SERVICE may only replay a historical receipt; new room release is S3-owned. */
export function allowNewQueueMutation(action:string):boolean{return action!=='COMPLETE_SERVICE';}
