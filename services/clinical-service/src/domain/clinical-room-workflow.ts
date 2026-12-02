export type RoomAction='PAUSE'|'RESUME';
export interface RoomWorkflowState {
  key:string; actorAccountId:string; action:RoomAction; state:'PENDING'|'APPLIED'|'REJECTED';
  expectedVersion:number; expectedVisitVersion:number; minVisitVersion:number;
  queueEntryId:string|null; visitStatusAfter:'WAITING_RESULTS'|'WAITING'|null;
}
export const uuid4=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(s);
const oid=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{24}$/.test(s);
export const roomVersion=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0&&n<=2147483647;
export function validRoomWorkflow(v:unknown):v is RoomWorkflowState {
  if(!v||typeof v!=='object'||Array.isArray(v))return false;
  const x=v as RoomWorkflowState;
  if(!uuid4(x.key)||!oid(x.actorAccountId)||!['PAUSE','RESUME'].includes(x.action)||!['PENDING','APPLIED','REJECTED'].includes(x.state)||!roomVersion(x.expectedVersion)||x.expectedVersion>=2147483647||!roomVersion(x.expectedVisitVersion)||x.expectedVisitVersion>=2147483647||!roomVersion(x.minVisitVersion))return false;
  return x.state==='APPLIED'?oid(x.queueEntryId)&&x.minVisitVersion===x.expectedVisitVersion+1&&x.visitStatusAfter===(x.action==='PAUSE'?'WAITING_RESULTS':'WAITING'):x.queueEntryId===null&&x.visitStatusAfter===null&&x.minVisitVersion<=x.expectedVisitVersion;
}
export function roomWorkflowBlocker(state:RoomWorkflowState|undefined,visitVersion:number):string|null{
  if(state===undefined)return null;
  if(!validRoomWorkflow(state))return 'ROOM_WORKFLOW_DATA_INVALID';
  if(state.state==='PENDING')return 'ROOM_WORKFLOW_PENDING';
  return visitVersion<state.minVisitVersion?'ROOM_WORKFLOW_CONTEXT_STALE':null;
}
export function roomActionAllowed(action:RoomAction,status:string,recordStatus:string,pendingResults:number,orderCount:number,hasPendingDraft:boolean){
  if(!['DRAFT','IN_PROGRESS'].includes(recordStatus)||hasPendingDraft||!Number.isSafeInteger(pendingResults)||pendingResults<0||!Number.isSafeInteger(orderCount)||orderCount<1||pendingResults>orderCount)return false;
  return action==='PAUSE'?status==='IN_EXAMINATION'&&pendingResults>0:status==='WAITING_RESULTS'&&pendingResults===0;
}
