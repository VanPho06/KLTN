export type WorkflowAttachmentPermission='dia.result.write'|'dia.result.release'|'dia.result.amend';
export function workflowAttachmentAllowed(permission:string,taskStatus:string,assigned:boolean,linked:boolean,explicitVersion:boolean):boolean {
  if(permission==='dia.result.write')return assigned&&(taskStatus==='IN_PROGRESS'&&!explicitVersion||['IN_PROGRESS','RESULT_READY','RELEASED'].includes(taskStatus)&&linked);
  if(permission==='dia.result.release')return ['RESULT_READY','RELEASED'].includes(taskStatus)&&linked;
  if(permission==='dia.result.amend')return taskStatus==='RELEASED'&&linked;
  return false;
}
