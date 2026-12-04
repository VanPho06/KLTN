import { InvalidStaffAccountInputError } from '../errors/invalid-staff-account-input.error.js';
export interface StaffAssignment { departmentId:string|null; specialtyIds:string[]; licenseNo:string|null }
const bad=(message:string):never=>{throw new InvalidStaffAccountInputError('body',message);};
function id(v:unknown):string { if(typeof v!=='string'||!/^[a-f0-9]{24}$/i.test(v))return bad('ID khoa/chuyên khoa không hợp lệ');return v.toLowerCase(); }
export function parseStaffAssignment(job:string, data:{departmentId?:unknown;specialtyIds?:unknown;licenseNo?:unknown}):StaffAssignment {
  const departmentId=data.departmentId==null?null:id(data.departmentId);
  const raw=data.specialtyIds===undefined?[]:data.specialtyIds;
  if(!Array.isArray(raw)||raw.length>20)return bad('Tối đa 20 chuyên khoa');
  const specialtyIds=raw.map(id).sort();
  if(new Set(specialtyIds).size!==specialtyIds.length)return bad('Chuyên khoa không được trùng');
  if(['DOCTOR','NURSE','TECHNICIAN'].includes(job)&&!departmentId)return bad('Cần chọn khoa công tác');
  if(job==='DOCTOR'&&!specialtyIds.length)return bad('Bác sĩ cần ít nhất một chuyên khoa');
  if(specialtyIds.length&&(!departmentId||!['DOCTOR','NURSE','TECHNICIAN'].includes(job)))return bad('Chuyên khoa không phù hợp loại công việc');
  const rawLicense=data.licenseNo;
  if(rawLicense!=null&&(typeof rawLicense!=='string'||rawLicense.length>100||/[\u0000-\u001f\u007f]/u.test(rawLicense)))return bad('Số giấy phép hành nghề không hợp lệ');
  const licenseNo=typeof rawLicense==='string'?rawLicense.trim()||null:null;
  return {departmentId,specialtyIds,licenseNo};
}
/** Fail closed for destructive changes: S2 and S1 do not share a transaction. */
export function canChangeAssignment(job:string, previous:StaffAssignment, next:StaffAssignment):boolean {
  if(!['DOCTOR','NURSE','TECHNICIAN'].includes(job))return true;
  return (!previous.departmentId||previous.departmentId===next.departmentId)&&previous.specialtyIds.every(id=>next.specialtyIds.includes(id));
}
