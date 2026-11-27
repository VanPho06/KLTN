import { fail } from '../errors.js';
import type { DiagnosticType, DiagnosticCatalogStatus } from '../value-objects/diagnostic-status.vo.js';
import type { ObjectIdString } from '../value-objects/object-id.vo.js';
import { DiagnosticDuration, type DiagnosticDurationSnapshot } from '../value-objects/diagnostic-duration.vo.js';
export interface DiagnosticConfigurationSnapshot extends DiagnosticDurationSnapshot {
  id:string; serviceId:ObjectIdString; serviceCode:string; name:string;
  serviceType:DiagnosticType; roomIds:ObjectIdString[];
  roomCapacity:number; requiresPayment:boolean; status:DiagnosticCatalogStatus; version:number;
}
export class DiagnosticConfiguration {
  private constructor(private readonly state:DiagnosticConfigurationSnapshot) {}
  static restore(state:DiagnosticConfigurationSnapshot):DiagnosticConfiguration {
    DiagnosticDuration.create(state);
    if(state.roomCapacity<1 || !Number.isSafeInteger(state.roomCapacity))
      fail('INVALID_CONFIGURATION','Sức chứa phòng không hợp lệ',409);
    return new DiagnosticConfiguration({...state,roomIds:[...state.roomIds]});
  }
  assertCanUseRoom(roomId:ObjectIdString):void {
    if(this.state.status!=='ACTIVE' || !this.state.roomIds.includes(roomId))
      fail('ROOM_NOT_CONFIGURED','Phòng chưa được cấu hình cho dịch vụ',409);
  }
  get duration(): DiagnosticDuration { return DiagnosticDuration.create(this.state); }
  toSnapshot():DiagnosticConfigurationSnapshot{return {...this.state,roomIds:[...this.state.roomIds]};}
}
