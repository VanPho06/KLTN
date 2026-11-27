import type {StaffDirectoryPort} from '../../application/ports/directory.port.js';
import type {Actor} from '../../application/dto/actor.dto.js';
import type {StaffReference} from '../../application/dto/directory.dto.js';
import {identifier} from '../../domain/policies.js';
import {DiagnosticError} from '../../domain/errors.js';
export class HttpStaffDirectoryAdapter implements StaffDirectoryPort{
 constructor(private readonly baseUrl:string,private readonly sharedKey:string){}
 async verify(token:string,actor:Actor,staffId:string,role:'DOCTOR'|'TECHNICIAN'):Promise<StaffReference>{
  let r:Response;
  try{r=await fetch(`${this.baseUrl}/internal/s4/staff/verify`,{
   method:'POST',headers:{Authorization:`Bearer ${token}`,'X-SHMS-Service-Key':this.sharedKey,'Content-Type':'application/json'},
   body:JSON.stringify({staffId,role}),redirect:'error',signal:AbortSignal.timeout(5000)});
  }catch{throw new DiagnosticError('IAM_UNAVAILABLE','Không tra được nhân viên S1',503);}
  if(r.status===401)throw new DiagnosticError('AUTHENTICATION_REQUIRED','Phiên đăng nhập hết hạn',401);
  if(r.status===403)throw new DiagnosticError('FORBIDDEN','Không có quyền quản lý ca trực hoặc nhân viên không hợp lệ',403);
  if(r.status!==200)throw new DiagnosticError('STAFF_NOT_ELIGIBLE','Không thể xác minh nhân viên S1',409);
  try{
   const raw=await r.text();if(raw.length>4096)throw Error();const v=JSON.parse(raw);
   if(!v?.data||v.data.jobType!==role||v.data.status!=='ACTIVE')throw Error();
   const s={id:identifier(v.data.staffId),facilityId:identifier(v.data.facilityId),jobType:v.data.jobType as StaffReference['jobType'],status:'ACTIVE' as const};
   if(s.id!==staffId||s.facilityId!==actor.facilityId)throw Error();return s;
  }catch{throw new DiagnosticError('STAFF_NOT_ELIGIBLE','Dữ liệu nhân viên S1 không hợp lệ',409);}
 }
}
