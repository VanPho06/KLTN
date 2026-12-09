/** Advisory only. Transactional S4 accept/start remain final authority. */
export interface TaskGateInput {status:string;assignedTo:string|null;staffId:string;roomId:string|null;requiresPayment:boolean;paymentStatus:string;activeConfig:boolean;eligibleRoomIds:readonly string[];onAssignedShift:boolean;}
export function taskWorkReadiness(x:TaskGateInput){
  const acceptBlockers:string[]=[],startBlockers:string[]=[];
  if(x.status!=='REQUESTED')acceptBlockers.push('TASK_NOT_REQUESTED');
  if(!x.activeConfig)acceptBlockers.push('CONFIG_NOT_ACTIVE');
  if(!x.eligibleRoomIds.length)acceptBlockers.push('NO_ELIGIBLE_SHIFT');
  if(x.status!=='ACCEPTED')startBlockers.push('TASK_NOT_ACCEPTED');
  if(!x.activeConfig)startBlockers.push('CONFIG_NOT_ACTIVE');
  if(x.assignedTo!==x.staffId)startBlockers.push('NOT_ASSIGNED');
  if(!x.roomId||!x.onAssignedShift)startBlockers.push('NOT_ON_ROOM_SHIFT');
  if(x.requiresPayment?x.paymentStatus!=='VERIFIED':!['VERIFIED','NOT_REQUIRED'].includes(x.paymentStatus))startBlockers.push('PAYMENT_NOT_VERIFIED');
  return {acceptBlockers,startBlockers,canAcceptPreview:acceptBlockers.length===0,canStartPreview:startBlockers.length===0};
}
