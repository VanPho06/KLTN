import type {PatientScope,PageQuery} from '../../domain/patient-history.policy.js';
export type HistoryRequest={kind:string;id?:string;attachmentId?:string;query:PageQuery};
export type HistoryResponse={type:'json';data:unknown}|{type:'file';mime:string;filename:string;bytes:Buffer};
export interface PatientHistoryDirectory {context(token:string):Promise<PatientScope>;}
export interface PatientHistoryRepository {read(scope:PatientScope,request:HistoryRequest):Promise<HistoryResponse>;}
export const jsonResult=(data:unknown):HistoryResponse=>({type:'json',data});
