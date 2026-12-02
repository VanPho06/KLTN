import type { RoomAction,RoomWorkflowState } from '../../domain/clinical-room-workflow.js';
export interface ClinicalRoomWorkflow {
  status(token:string,visitId:string):Promise<{visitStatus:string;visitVersion:number;recordVersion:number|null;state:RoomWorkflowState|null;pendingResults:number;orderCount:number;canPause:boolean;canResume:boolean}>;
  execute(token:string,visitId:string,action:RoomAction,body:unknown,key:unknown,correlationId:string):Promise<RoomWorkflowState>;
}
