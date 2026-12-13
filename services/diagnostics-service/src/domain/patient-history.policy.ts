export class PatientHistoryError extends Error {
  constructor(readonly status:number, readonly code:string, message:string){super(message);}
}
export const invalid=()=>new PatientHistoryError(400,'INVALID_HISTORY_INPUT','Bộ lọc hoặc mã chứng từ không hợp lệ.');
export const missing=()=>new PatientHistoryError(404,'HISTORY_NOT_FOUND','Không tìm thấy dữ liệu được phép xem.');
export const unavailable=()=>new PatientHistoryError(503,'PATIENT_HISTORY_UNAVAILABLE','Chưa thể tải thông tin. Vui lòng thử lại.');
export const objectId=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v);
export function id(v:unknown):string{if(!objectId(v))throw invalid();return v;}
export type PatientScope={accountId:string;facilityId:string;patientId:string;patientCode:string;fullName:string};
export function parseScope(v:unknown):PatientScope{
  if(!v||typeof v!=='object'||Array.isArray(v))throw unavailable();
  const d=v as Record<string,unknown>;
  if(d.contractVersion!==1||!objectId(d.accountId)||!objectId(d.facilityId)||!objectId(d.patientId)||typeof d.patientCode!=='string'||!d.patientCode||d.patientCode.length>100||typeof d.fullName!=='string'||!d.fullName||d.fullName.length>200)throw unavailable();
  return {accountId:d.accountId,facilityId:d.facilityId,patientId:d.patientId,patientCode:d.patientCode,fullName:d.fullName};
}
export type PageQuery={page:number;limit:number;visitId?:string};
export function pageQuery(raw:unknown,allowVisit:boolean):PageQuery{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw invalid();
  const q=raw as Record<string,unknown>;
  if(Object.keys(q).some(k=>!['page','limit',...(allowVisit?['visitId']:[])].includes(k)))throw invalid();
  const num=(v:unknown,def:number,max:number)=>{if(v===undefined)return def;if(typeof v!=='string'||! /^[1-9]\d*$/.test(v)||Number(v)>max)throw invalid();return Number(v);};
  return {page:num(q.page,1,1000),limit:num(q.limit,20,50),...(q.visitId!==undefined?{visitId:id(q.visitId)}:{})};
}
export function emptyQuery(q:unknown){if(!q||typeof q!=='object'||Array.isArray(q)||Object.keys(q).length)throw invalid();}
export function pageResult<T>(rows:T[],q:PageQuery){return {items:rows.slice(0,q.limit),page:q.page,limit:q.limit,hasMore:rows.length>q.limit};}
export const READABLE_CLINICAL_STATUSES=['SIGNED','AMENDED'] as const;
export const READABLE_PRESCRIPTION_STATUSES=['SIGNED','REVOKED'] as const;
export const READABLE_RESULT_STATUSES=['RELEASED','AMENDED'] as const;
export const canReadClinical=(status:unknown)=>READABLE_CLINICAL_STATUSES.some(s=>s===status);
export const canReadPrescription=(status:unknown)=>READABLE_PRESCRIPTION_STATUSES.some(s=>s===status);
export const canReadResult=(status:unknown)=>READABLE_RESULT_STATUSES.some(s=>s===status);
export function owns(c:PatientScope,facilityId:string,patientId:string){return c.facilityId===facilityId&&c.patientId===patientId;}
export const canReadInvoice=(status:unknown,issuedAt:unknown)=>['ISSUED','PARTIALLY_PAID','PAID','CANCELLED'].includes(String(status))&&typeof issuedAt==='string'&&Number.isFinite(Date.parse(issuedAt));
export function sameScope(a:PatientScope,b:PatientScope){return a.accountId===b.accountId&&a.facilityId===b.facilityId&&a.patientId===b.patientId&&a.patientCode===b.patientCode&&a.fullName===b.fullName;}
export function bearer(value:unknown){const token=typeof value==='string'&&value.length<=8200?/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(value)?.[1]:undefined;if(!token)throw new PatientHistoryError(401,'AUTHENTICATION_REQUIRED','Vui lòng đăng nhập.');return token;}
