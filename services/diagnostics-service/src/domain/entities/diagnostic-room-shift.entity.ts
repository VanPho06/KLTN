import { fail } from '../errors.js';
import type { DiagnosticStaffRole } from '../value-objects/diagnostic-status.vo.js';
import type { ObjectIdString } from '../value-objects/object-id.vo.js';
export interface DiagnosticRoomShiftSnapshot {
  roomId:ObjectIdString; staffId:ObjectIdString; role:DiagnosticStaffRole;
  startAt:Date; endAt:Date;
}
export class DiagnosticRoomShift {
  private constructor(private readonly state:DiagnosticRoomShiftSnapshot) {}
  static create(state:DiagnosticRoomShiftSnapshot):DiagnosticRoomShift {
    const length=state.endAt.getTime()-state.startAt.getTime();
    if(!Number.isFinite(length)||length<=0||length>31*86400000)
      fail('INVALID_INPUT','Ca trực vượt giới hạn',400);
    return new DiagnosticRoomShift({...state,startAt:new Date(state.startAt),endAt:new Date(state.endAt)});
  }
  covers(at:Date):boolean{return this.state.startAt<=at && at<this.state.endAt;}
  toSnapshot():DiagnosticRoomShiftSnapshot{return {...this.state,startAt:new Date(this.state.startAt),endAt:new Date(this.state.endAt)};}
}
