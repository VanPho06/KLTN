import type { StaffAssignment } from '../application/validation/staff-assignment.js';
import { InvalidStaffAccountInputError } from '../application/errors/invalid-staff-account-input.error.js';
export type VerifyStaffCatalog = (facilityId:string, authorizationHeader:string|undefined, assignment:StaffAssignment)=>Promise<void>;
export const verifyStaffCatalog:VerifyStaffCatalog=async(facilityId,authorizationHeader,assignment)=>{
  if(!assignment.departmentId&&!assignment.specialtyIds.length)return;
  if(!authorizationHeader||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/i.test(authorizationHeader)||authorizationHeader.length>8192)throw new InvalidStaffAccountInputError('body','Thiếu xác thực danh mục');
  const base=new URL(process.env.SHMS_STAFF_CATALOG_URL??'http://127.0.0.1:3002');
  if(!['http:','https:'].includes(base.protocol)||base.username||base.password||base.search||base.hash||base.pathname!=='/')throw new Error('SHMS_STAFF_CATALOG_URL phải là origin S2');
  const read=async(kind:'departments'|'specialties',id:string)=>{
    const r=await fetch(new URL(`/access/catalog/${kind}/${id}`,base),{headers:{Authorization:authorizationHeader},redirect:'error',signal:AbortSignal.timeout(4000)}).catch(()=>null);
    if(!r||!r.ok)throw new InvalidStaffAccountInputError('body','Không xác minh được danh mục S2. Kiểm tra kết nối và quyền đọc khoa/chuyên khoa.');
    const body=await r.json() as {data?:{id?:string;facilityId?:string;status?:string;departmentId?:string}};
    const item=body.data;
    if(!item||item.id!==id||item.facilityId!==facilityId||item.status!=='ACTIVE')throw new InvalidStaffAccountInputError('body','Khoa/chuyên khoa phải hoạt động và thuộc cùng cơ sở');
    return item;
  };
  if(assignment.departmentId)await read('departments',assignment.departmentId);
  await Promise.all(assignment.specialtyIds.map(async id=>{const item=await read('specialties',id);if(item.departmentId!==assignment.departmentId)throw new InvalidStaffAccountInputError('body','Chuyên khoa không thuộc khoa đã chọn');}));
};
