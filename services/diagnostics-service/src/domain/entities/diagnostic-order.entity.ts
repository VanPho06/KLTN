import { fail } from '../errors.js';
import type { ObjectIdString } from '../value-objects/object-id.vo.js';
import type { DiagnosticType } from '../value-objects/diagnostic-status.vo.js';
export type DiagnosticOrderStatus = 'SUBMITTED'|'PARTIALLY_COMPLETED'|'COMPLETED'|'CANCELLED';
export interface DiagnosticOrderItemSnapshot {
  itemId:string; serviceId:ObjectIdString; serviceCode:string;
  serviceType:DiagnosticType;
}
export interface DiagnosticOrderSnapshot {
  id:ObjectIdString; facilityId:ObjectIdString; visitId:ObjectIdString;
  patientId:ObjectIdString; doctorId:ObjectIdString; status:DiagnosticOrderStatus;
  items:DiagnosticOrderItemSnapshot[];
}
export class DiagnosticOrder {
  private constructor(private readonly state:DiagnosticOrderSnapshot) {}
  static restore(state:DiagnosticOrderSnapshot):DiagnosticOrder {
    if(new Set(state.items.map(x=>x.itemId)).size!==state.items.length)
      fail('ORDER_INCONSISTENT','Trùng hạng mục chỉ định',409);
    return new DiagnosticOrder({...state,items:state.items.map(x=>({...x}))});
  }
  get isCompleted():boolean{return this.state.status==='COMPLETED';}
  toSnapshot():DiagnosticOrderSnapshot{return {...this.state,items:this.state.items.map(x=>({...x}))};}
}
