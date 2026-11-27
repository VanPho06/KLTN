import { fail } from '../errors.js';
import type { ObjectIdString } from '../value-objects/object-id.vo.js';
import type { DiagnosticPriority, DiagnosticType, PaymentStatus, TaskStatus } from '../value-objects/diagnostic-status.vo.js';
/** Full task state without BSON, Express or DTO dependencies. */
export interface DiagnosticTaskSnapshot {
  id: ObjectIdString; orderId: ObjectIdString; orderItemId: string;
  visitId: ObjectIdString; patientId: ObjectIdString; doctorId: ObjectIdString; serviceId: ObjectIdString;
  serviceSnapshot: { serviceType: DiagnosticType; name: string; serviceCode: string; version?: number; source?: 'S2' };
  status: TaskStatus; paymentStatus: PaymentStatus; requiresPayment: boolean;
  roomId: ObjectIdString | null; assignedTo: ObjectIdString | null;
  version: number; configurationVersion: number | null; priority: DiagnosticPriority;
  preparationMinutes: number | null; procedureMinutes: number | null;
  turnaroundMinutes: number | null;
  acceptedAt: Date | null; startedAt: Date | null;
  performedAt: Date | null; releasedAt: Date | null;
}
export class DiagnosticTask {
  private constructor(private readonly state: DiagnosticTaskSnapshot) {}
  static restore(snapshot: DiagnosticTaskSnapshot): DiagnosticTask {
    return new DiagnosticTask({...snapshot, serviceSnapshot:{...snapshot.serviceSnapshot}});
  }
  get status(): TaskStatus { return this.state.status; }
  get serviceId(): string { return this.state.serviceId; }
  get roomId(): string|null { return this.state.roomId; }
  assertTransition(expectedVersion:number, status:TaskStatus, staffId?:string):void {
    if(this.state.status!==status||this.state.version!==expectedVersion)
      fail('VERSION_CONFLICT','Tác vụ đã thay đổi trạng thái',409);
    if(staffId && this.state.assignedTo!==staffId)
      fail('FORBIDDEN','Không phải nhân viên được phân công',403);
  }
  assertPaymentVerified():void {
    if(this.state.requiresPayment && this.state.paymentStatus!=='VERIFIED')
      fail('PAYMENT_NOT_VERIFIED','Chưa xác minh thanh toán từ S6',409);
  }
  assertReleased():void {
    if(this.state.status!=='RELEASED')fail('RESULT_NOT_RELEASED','Tác vụ chưa được công bố',409);
  }
  toSnapshot():DiagnosticTaskSnapshot { return {...this.state,serviceSnapshot:{...this.state.serviceSnapshot}}; }
}
