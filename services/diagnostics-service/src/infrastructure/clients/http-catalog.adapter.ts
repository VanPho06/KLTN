import type {CatalogDirectoryPort} from '../../application/ports/directory.port.js';
import type {RoomReference, ServiceReference} from '../../application/dto/directory.dto.js';
import {identifier} from '../../domain/policies.js';
import {DiagnosticError} from '../../domain/errors.js';
function record(v:unknown):Record<string,unknown>{if(!v||typeof v!=='object'||Array.isArray(v))throw new Error('CATALOG_SHAPE');return v as Record<string,unknown>;}
export class HttpCatalogAdapter implements CatalogDirectoryPort{
 constructor(private readonly baseUrl:string){}
 private async read(token:string,path:string){
  let response:Response;
  try{response=await fetch(`${this.baseUrl}/access/catalog/${path}`,{
   headers:{Authorization:`Bearer ${token}`},signal:AbortSignal.timeout(5000),redirect:'error'});
  }catch{throw new DiagnosticError('ACCESS_UNAVAILABLE','Không thể kết nối S2',503);}
  if(response.status===401)throw new DiagnosticError('AUTHENTICATION_REQUIRED','Phiên đăng nhập hết hạn',401);
  if(response.status===403)throw new DiagnosticError('FORBIDDEN','Không đủ quyền đọc danh mục S2',403);
  if(response.status!==200)throw new DiagnosticError('INVALID_REFERENCE','S2 từ chối danh mục',409);
  try{const s=await response.text();if(s.length>32768)throw Error();return record(record(JSON.parse(s)).data);}
  catch{throw new DiagnosticError('ACCESS_UNAVAILABLE','S2 trả contract sai',503);}
 }
 async service(token:string,id:string):Promise<ServiceReference>{
  const r=await this.read(token,`services/${encodeURIComponent(id)}`);
  try{
   if(r.serviceType!=='LAB'&&r.serviceType!=='IMAGING')throw Error();
   if(r.status!=='ACTIVE'&&r.status!=='INACTIVE')throw Error();
   if(typeof r.serviceCode!=='string'||typeof r.name!=='string')throw Error();
   return {id:identifier(r.id),facilityId:identifier(r.facilityId),serviceCode:r.serviceCode,name:r.name,serviceType:r.serviceType,status:r.status};
  }catch{throw new DiagnosticError('INVALID_REFERENCE','Dịch vụ CLS không hợp lệ',409);}
 }
 async room(token:string,id:string):Promise<RoomReference>{
  const r=await this.read(token,`rooms/${encodeURIComponent(id)}`);
  try{
   if(r.roomType!=='LAB'&&r.roomType!=='IMAGING')throw Error();
   if(!['ACTIVE','INACTIVE','MAINTENANCE'].includes(String(r.status)))throw Error();
   return {id:identifier(r.id),facilityId:identifier(r.facilityId),roomType:r.roomType,status:r.status as RoomReference['status']};
  }catch{throw new DiagnosticError('INVALID_REFERENCE','Phòng CLS không hợp lệ',409);}
 }
}
