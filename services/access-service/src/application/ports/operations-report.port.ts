import type {ReportActor,ReportQuery,OperationsReport} from '../../domain/supervision/operations-report.policy.js';
import type {S2CatalogPermission} from '../../domain/catalog/catalog-permisstion.js';
export type OperationsPermission=S2CatalogPermission|'vis.reception.overview'|'vis.department.overview'|'vis.nursing.overview';
export interface OperationsAuthority{authorize(token:string,permission:OperationsPermission,departmentId?:string):Promise<ReportActor>}
export interface OperationsRepository{read(actor:ReportActor,q:ReportQuery,now:number):Promise<OperationsReport>}
export interface OperationsDoctorDirectory{doctors(facilityId:string,ids:string[]):Promise<{practitionerId:string;fullName:string}[]>}
