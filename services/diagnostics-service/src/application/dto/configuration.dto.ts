import type { ObjectIdString } from '../../domain/value-objects/object-id.vo.js';
import type { DiagnosticCatalogStatus,DiagnosticStaffRole } from '../../domain/value-objects/diagnostic-status.vo.js';
import type { DiagnosticDurationSnapshot } from '../../domain/value-objects/diagnostic-duration.vo.js';
import type { DiagnosticConfigurationSnapshot } from '../../domain/entities/diagnostic-configuration.entity.js';
export interface ConfigurationInput extends DiagnosticDurationSnapshot {
  expectedVersion?:number; roomIds:ObjectIdString[]; roomCapacity:number;
  requiresPayment:boolean;status:DiagnosticCatalogStatus;
}
export type ConfigurationView = DiagnosticConfigurationSnapshot;
export interface ShiftInput {
  roomId:ObjectIdString;staffId:ObjectIdString;role:DiagnosticStaffRole;
  startAt:string;endAt:string;
}
