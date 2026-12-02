import type { CatalogActor } from './catalog-authorization.port.js';
import type { QueueAction, QueueStatus } from '../../domain/queue/queue-entry.js';
export interface QueueCommand {
  action:QueueAction; targetId:string; idempotencyKey:string;
  expectedVersion?:number; serviceDate?:string; reason?:string;
  // Required only for COMPLETE_SERVICE; validated at the application boundary.
  expectedVisitVersion?:number;
}
export interface QueueEntryView {
  id:string; facilityId:string; visitId:string; visitCode:string; patientId:string;
  roomId:string; doctorId:string; queueId:string; serviceDate:string; timeZone:string;
  roomCodeSnapshot:string; roomNameSnapshot:string; ticketNumber:number; displayCode:string;
  priorityClass:'NORMAL'; status:QueueStatus; active:boolean; serving:boolean;
  checkedInAt:string; calledAt:string|null; inServiceAt:string|null; completedAt:string|null;
  absentAt:string|null; callCount:number; version:number; createdAt:string; updatedAt:string;
}
export interface QueueEventView {
  id:string; queueEntryId:string; eventType:string; actorId:string|null; occurredAt:string;
  reason:string|null; metadata:Record<string,unknown>;
}
export interface QueueQuery { page:number;limit:number;serviceDate?:string;status?:QueueStatus; doctorId?:string; }
export interface QueueRoomOverview { roomId:string; roomName:string; roomCode:string; counts:Record<QueueStatus,number>; currentCode:string|null; canCall:boolean; }
export interface QueueMutationSummary {
  operationId:string; action:QueueAction; entry:QueueEntryView;
  visitStatusAfter:string;visitVersionAfter:number;
}
export interface QueueMutationResult { summary:QueueMutationSummary;replayed:boolean; }
export interface QueueRepository {
  overview(facilityId:string,serviceDate:string,doctorId?:string):Promise<QueueRoomOverview[]>;
  execute(actor:CatalogActor,command:QueueCommand,correlationId:string):Promise<QueueMutationResult>;
  detail(facilityId:string,id:string):Promise<QueueEntryView|null>;
  listRoom(facilityId:string,roomId:string,q:QueueQuery):Promise<{items:QueueEntryView[];hasMore:boolean}>;
  listVisit(facilityId:string,visitId:string,q:QueueQuery):Promise<{items:QueueEntryView[];hasMore:boolean}>;
  events(facilityId:string,id:string,q:QueueQuery):Promise<{items:QueueEventView[];hasMore:boolean}>;
}
