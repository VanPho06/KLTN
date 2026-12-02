export const QUEUE_STATUSES = ['WAITING','CALLED','IN_SERVICE','DONE','ABSENT','CANCELLED'] as const;
export type QueueStatus = typeof QUEUE_STATUSES[number];
export const QUEUE_ACTIONS = ['ENQUEUE','CALL_NEXT','RECALL','MARK_ABSENT','START_SERVICE','COMPLETE_SERVICE','PAUSE_FOR_RESULTS','RESUME_AFTER_RESULTS'] as const;
export type QueueAction = typeof QUEUE_ACTIONS[number];
export const QUEUE_PERMISSIONS = {
  ENQUEUE:'que.entry.enqueue', CALL_NEXT:'que.entry.call', RECALL:'que.entry.recall',
  MARK_ABSENT:'que.entry.mark-absent', START_SERVICE:'que.entry.start-service',
  COMPLETE_SERVICE:'que.entry.complete-service',
  PAUSE_FOR_RESULTS:'que.entry.complete-service', RESUME_AFTER_RESULTS:'que.entry.enqueue',
} as const;
export function roomQueueId(roomId:string):string { return `ROOM:${roomId.toLowerCase()}`; }
export function ticketDisplay(roomCode:string,number:number):string { return `${roomCode}-${String(number).padStart(3,'0')}`; }
// NORMAL FIFO only. No manual reorder, AI score or unapproved priority policy.
export function queueState(status:QueueStatus){
  return {active:['WAITING','CALLED','IN_SERVICE'].includes(status),serving:['CALLED','IN_SERVICE'].includes(status)};
}
// SHMS Clinical Pause Resume patch: v1
