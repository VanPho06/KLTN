import type { IamCatalogConfig } from './http-catalog-authorization.js';
import type { CatalogActor } from '../../application/ports/catalog-authorization.port.js';
import type { AppointmentPatientMatch } from '../../application/ports/appointment.repository.js';
import { CatalogError } from '../../application/errors/catalog.error.js';
function object(v:unknown):v is Record<string,unknown>{return !!v&&typeof v==='object'&&!Array.isArray(v);}
export async function searchAppointmentPatientDirectory(config:IamCatalogConfig,token:string,actor:CatalogActor,term:string):Promise<AppointmentPatientMatch[]>{
  try {
    const r=await fetch(`${config.baseUrl}/internal/s2/scheduling/patients/appointment-search`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(config.timeoutMs),headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,'X-SHMS-Service-Key':config.sharedKey},body:JSON.stringify({q:term})});
    if(!r.body||!r.headers.get('content-type')?.includes('application/json'))throw Error('Invalid IAM response');
    const reader=r.body.getReader(),chunks:Uint8Array[]=[];let size=0;
    try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>1024*1024){await reader.cancel();throw Error('IAM response too large');}chunks.push(value);}}finally{reader.releaseLock();}
    const body:unknown=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const errorCode=object(body)&&object(body.error)?body.error.code:null;
    if(r.status===401&&['AUTHENTICATION_REQUIRED','INVALID_ACCESS_TOKEN','ACCESS_TOKEN_EXPIRED'].includes(String(errorCode)))throw new CatalogError('AUTHENTICATION_REQUIRED','Phiên đăng nhập không hợp lệ');
    if(r.status===403&&errorCode==='FORBIDDEN')throw new CatalogError('FORBIDDEN','Không có quyền đọc lịch hẹn');
    if(r.status===400&&errorCode==='INVALID_PATIENT_REQUEST')throw new CatalogError('INVALID_INPUT','Từ khóa quá rộng hoặc không hợp lệ; hãy nhập cụ thể hơn');
    if(r.status!==200||!object(body)||!object(body.data))throw Error('Invalid IAM response');
    const d=body.data,a=d.actor;
    if(d.contractVersion!==1||!object(a)||a.contractVersion!==1||a.allowed!==true||a.permission!=='apt.appointment.read'||a.accountId!==actor.accountId||a.staffId!==actor.staffId||a.facilityId!==actor.facilityId||!Array.isArray(d.result)||d.result.length>1000)throw Error('IAM scope changed');
    const seen=new Set<string>();
    return d.result.map((p:unknown)=>{
      if(!object(p)||typeof p.patientId!=='string'||!/^[a-f0-9]{24}$/.test(p.patientId)||seen.has(p.patientId)||typeof p.fullName!=='string'||!p.fullName.trim()||p.fullName.length>200||!(p.phoneHint===null||(typeof p.phoneHint==='string'&&/^[+0-9•]{2,32}$/.test(p.phoneHint))))throw Error('Invalid patient search DTO');
      seen.add(p.patientId);return {patientId:p.patientId,fullName:p.fullName,phoneHint:p.phoneHint};
    });
  }catch(e){if(e instanceof CatalogError)throw e;throw new CatalogError('IAM_UNAVAILABLE','Chưa thể tìm kiếm hồ sơ người bệnh với S1');}
}
