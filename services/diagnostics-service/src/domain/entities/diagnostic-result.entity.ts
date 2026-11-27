import { fail } from '../errors.js';
import type { ResultStatus } from '../value-objects/diagnostic-status.vo.js';
import type { ObjectIdString } from '../value-objects/object-id.vo.js';
export interface DiagnosticResultSnapshot {
  id:ObjectIdString; taskId:ObjectIdString; status:ResultStatus;
  version:number; criticalFlag:boolean; doctorAcknowledgedAt:Date|null;
}
export class DiagnosticResult {
  private constructor(private readonly state:DiagnosticResultSnapshot) {}
  static restore(snapshot:DiagnosticResultSnapshot):DiagnosticResult {
    return new DiagnosticResult({...snapshot});
  }
  assertEditable():void {
    if(this.state.status!=='DRAFT')fail('RESULT_FINALIZED','Kết quả đã hoàn thiện',409);
  }
  assertAmendable(expectedVersion:number):void {
    if(!['RELEASED','AMENDED'].includes(this.state.status)||this.state.version!==expectedVersion)
      fail('VERSION_CONFLICT','Đính chính bị xung đột',409);
  }
  assertAcknowledgeable(expectedVersion:number):void {
    if(!['RELEASED','AMENDED'].includes(this.state.status)||this.state.version!==expectedVersion)
      fail('VERSION_CONFLICT','Kết quả chưa công bố hoặc đã thay đổi',409);
  }
  toSnapshot():DiagnosticResultSnapshot{return {...this.state};}
}
