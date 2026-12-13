import {PatientHistoryError,parseScope,unavailable} from '../../domain/patient-history.policy.js';
import type {PatientHistoryDirectory} from '../../application/ports/patient-history.port.js';
export class HttpPatientHistoryDirectory implements PatientHistoryDirectory {
 constructor(private readonly service:string,private readonly baseUrl=process.env.PATIENT_HISTORY_IAM_BASE_URL??'',private readonly key=process.env.PATIENT_HISTORY_KEY??''){}
 async context(token:string){
  try{
   const u=new URL(this.baseUrl);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/'||u.search||u.hash||! /^[a-f0-9]{64}$/i.test(this.key))throw unavailable();
   const r=await fetch(`${u.origin}/internal/${this.service}/patient-history/context`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'X-SHMS-Service-Key':this.key,'Content-Type':'application/json'},body:'{}',redirect:'error',signal:AbortSignal.timeout(5000)});
   if(!r.body||!r.headers.get('content-type')?.includes('application/json'))throw unavailable();
   const reader=r.body.getReader();const chunks:Uint8Array[]=[];let n=0;try{for(;;){const p=await reader.read();if(p.done)break;n+=p.value.length;if(n>32768){await reader.cancel();throw unavailable();}chunks.push(p.value);}}finally{reader.releaseLock();}
   const b=JSON.parse(Buffer.concat(chunks).toString('utf8')) as {data?:unknown;error?:{code?:string}};
   if(r.status===401&&['AUTHENTICATION_REQUIRED','INVALID_ACCESS_TOKEN','ACCESS_TOKEN_EXPIRED'].includes(b.error?.code??''))throw new PatientHistoryError(401,'INVALID_ACCESS_TOKEN','Phiên đăng nhập hết hiệu lực.');
   if(r.status===403&&b.error?.code==='FORBIDDEN')throw new PatientHistoryError(403,'FORBIDDEN','Chỉ dành cho tài khoản bệnh nhân.');
   if(r.status===422&&b.error?.code==='PATIENT_PROFILE_REQUIRED')throw new PatientHistoryError(422,'PATIENT_PROFILE_REQUIRED','Vui lòng hoàn thiện hồ sơ bệnh nhân.');
   if(r.status!==200)throw unavailable();return parseScope(b.data);
  }catch(e){if(e instanceof PatientHistoryError)throw e;throw unavailable();}
 }
}
