import type { ObjectIdString } from '../../domain/value-objects/object-id.vo.js';
import type { DiagnosticType,DiagnosticStaffRole } from '../../domain/value-objects/diagnostic-status.vo.js';
/** Cross-service logical reference, not a local MongoDB association. */
export interface ServiceReference {
  id:ObjectIdString; facilityId:ObjectIdString; serviceCode:string;
  name:string; serviceType:DiagnosticType; status:'ACTIVE'|'INACTIVE';
}
export interface RoomReference {
  id:ObjectIdString; facilityId:ObjectIdString; roomType:DiagnosticType;
  status:'ACTIVE'|'INACTIVE'|'MAINTENANCE';
}
export interface StaffReference {
  id:ObjectIdString;facilityId:ObjectIdString;
  jobType:DiagnosticStaffRole;status:'ACTIVE';
}
