import type { ServiceType } from '../../domain/catalog/service-catalog.policy.js';
import type { CatalogStatus } from '../../domain/catalog/catalog.constants.js';
import type { CatalogActor } from './catalog-authorization.port.js';
export interface ServiceCatalogView {
  id:string; facilityId:string; serviceCode:string; name:string; serviceType:ServiceType;
  departmentId:string | null; specialtyId:string | null; durationMinutes:number;
  requiresRoom:boolean; status:CatalogStatus; version:number;
}
export interface CreateServiceCatalogInput {
  serviceCode:string; name:string; serviceType:ServiceType;
  departmentId:string | null; specialtyId:string | null;
  durationMinutes:number; requiresRoom:boolean;
}
export interface ServiceCatalogPatch {name?:string; durationMinutes?:number; requiresRoom?:boolean;}
export interface ServiceCatalogQuery {
  page:number; limit:number; q?:string; status?:CatalogStatus; serviceType?:ServiceType;
  departmentId?:string; specialtyId?:string; requiresRoom?:boolean;
}
export type ServiceCatalogCommand =
  | {operation:'CREATE';fields:CreateServiceCatalogInput}
  | {operation:'UPDATE';id:string;expectedVersion:number;fields:ServiceCatalogPatch}
  | {operation:'SET_STATUS';id:string;expectedVersion:number;status:CatalogStatus;reason:string};
export interface ServiceCatalogPage {items:ServiceCatalogView[]; page:number; limit:number; hasMore:boolean;}
export interface ServiceCatalogWriteResult {item:ServiceCatalogView;changed:boolean;}
export interface ServiceCatalogRepository {
  list(facilityId:string,query:ServiceCatalogQuery):Promise<ServiceCatalogPage>;
  findById(facilityId:string,id:string):Promise<ServiceCatalogView | null>;
  mutate(actor:CatalogActor,command:ServiceCatalogCommand,correlationId:string):Promise<ServiceCatalogWriteResult>;
}
