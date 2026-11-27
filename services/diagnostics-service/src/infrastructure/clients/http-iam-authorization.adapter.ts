import type {AuthorizationPort} from '../../application/ports/auth.port.js';
import type {Actor, Permission} from '../../application/dto/actor.dto.js';
import {identifier} from '../../domain/policies.js';
import {DiagnosticError} from '../../domain/errors.js';
function isObject(v:unknown):v is Record<string,unknown>{return !!v&&typeof v==='object'&&!Array.isArray(v);}
export class HttpIamAuthorizationAdapter implements AuthorizationPort{
 constructor(private readonly baseUrl:string,private readonly sharedKey:string){}
 async authorize(token:string,permission:Permission):Promise<Actor>{
  if(!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)||token.length>8192)
   throw new DiagnosticError('AUTHENTICATION_REQUIRED','Token không hợp lệ',401);
  let response:Response;
  try{response=await fetch(`${this.baseUrl}/internal/s4/catalog/authorize`,{
   method:'POST',headers:{Authorization:`Bearer ${token}`,'X-SHMS-Service-Key':this.sharedKey,'Content-Type':'application/json'},
   body:JSON.stringify({permission}),signal:AbortSignal.timeout(5000),redirect:'error'});
  }catch{throw new DiagnosticError('IAM_UNAVAILABLE','S1 chưa sẵn sàng',503);}
  if(response.status===401)throw new DiagnosticError('AUTHENTICATION_REQUIRED','Phiên đăng nhập hết hạn',401);
  if(response.status===403)throw new DiagnosticError('FORBIDDEN','Thiếu quyền S4',403);
  if(response.status!==200||!response.headers.get('content-type')?.includes('application/json'))throw new DiagnosticError('IAM_UNAVAILABLE','Không xác minh được quyền',503);
  let payload:unknown;try{const s=await response.text();if(s.length>8192)throw Error();payload=JSON.parse(s);}catch{throw new DiagnosticError('IAM_UNAVAILABLE','S1 trả dữ liệu không hợp lệ',503);}
  if(!isObject(payload)||!isObject(payload.data)||payload.data.allowed!==true||payload.data.contractVersion!==1||payload.data.permission!==permission)
   throw new DiagnosticError('IAM_UNAVAILABLE','S1 trả quyết định không hợp lệ',503);
  try{return {accountId:identifier(payload.data.accountId),staffId:identifier(payload.data.staffId),facilityId:identifier(payload.data.facilityId),permission};}
  catch{throw new DiagnosticError('IAM_UNAVAILABLE','Phạm vi IAM không hợp lệ',503);}
 }
}
