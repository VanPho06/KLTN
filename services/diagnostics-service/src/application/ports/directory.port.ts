import type {Actor} from '../dto/actor.dto.js';
import type {RoomReference, ServiceReference, StaffReference} from '../dto/directory.dto.js';
export interface CatalogDirectoryPort {
  service(token:string, serviceId:string):Promise<ServiceReference>;
  room(token:string, roomId:string):Promise<RoomReference>;
}
export interface StaffDirectoryPort { 
  verify(token:string, actor:Actor, staffId:string, role:'DOCTOR'|'TECHNICIAN'):Promise<StaffReference>; 
}
