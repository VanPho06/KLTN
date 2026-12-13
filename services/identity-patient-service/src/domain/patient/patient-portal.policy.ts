import {normalizeRegistration,normalizeBookingPhone,type Registration} from './booking-patient-registration.policy.js';
import {validId,validVersion,updateReason} from './patient-profile.policy.js';
export class PatientPortalError extends Error {constructor(readonly status:number,readonly code:string,message:string){super(message);}}
export const fail=(status:number,code:string,message:string):never=>{throw new PatientPortalError(status,code,message);};
export function exact(raw:unknown,keys:readonly string[]):Record<string,unknown>{if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==keys.length||!keys.every(k=>Object.hasOwn(raw,k)))return fail(400,'INVALID_INPUT','Dữ liệu yêu cầu không hợp lệ.');return raw as Record<string,unknown>;}
export function identifier(v:unknown):string{if(!validId(v))return fail(400,'INVALID_INPUT','ID không hợp lệ.');return v;}
export function version(v:unknown):number{if(!validVersion(v))return fail(400,'INVALID_INPUT','Phiên bản không hợp lệ.');return v;}
export function phone(v:unknown):string{const p=normalizeBookingPhone(v);if(!p)return fail(400,'INVALID_INPUT','Số điện thoại không hợp lệ.');return p;}
export function registration(raw:unknown):Registration{const p=normalizeRegistration(raw);if(!p)return fail(400,'INVALID_INPUT','Kiểm tra họ tên, ngày sinh, giới tính và liên hệ.');return p;}
export function reason(v:unknown):string{const r=updateReason(v);if(!r)return fail(400,'INVALID_INPUT','Lý do cần 3–500 ký tự.');return r;}
export function password(v:unknown,min=8):string{if(typeof v!=='string'||Array.from(v).length<min||Buffer.byteLength(v,'utf8')>72)return fail(400,'INVALID_PASSWORD','Mật khẩu cần ít nhất 8 ký tự (tối đa 72 byte UTF-8).');return v;}
export function linkCode(v:unknown){if(typeof v!=='string'||! /^[a-f0-9]{24}\.[a-f0-9]{32}$/.test(v))return fail(400,'INVALID_LINK_CODE','Mã liên kết không hợp lệ hoặc đã hết hạn.');return v;}
export function resetCode(v:unknown):string{if(typeof v!=='string'||!/^\d{6}$/.test(v))return fail(400,'INVALID_OTP','Mã xác minh gồm 6 chữ số.');return v;}
export function challengeId(v:unknown):string{if(typeof v!=='string'||! /^[a-f0-9]{32}$/.test(v))return fail(400,'INVALID_OTP','Mã xác minh không hợp lệ.');return v;}
export const canAutoCreate=(level:string)=>level==='CLEAR';
export const verified=(row:Record<string,unknown>)=>row.accountType==='PATIENT'&&row.status==='ACTIVE'&&row.verifiedAt instanceof Date&&Number.isFinite(+row.verifiedAt);
export function canClaim(c:{accountId:string;patientVersion:number;expiresAt:Date;usedAt?:Date|null;codeHash:string},accountId:string,patientVersion:number,hash:string,now:Date){return c.accountId===accountId&&c.patientVersion===patientVersion&&c.codeHash===hash&&c.usedAt==null&&c.expiresAt instanceof Date&&+c.expiresAt>+now;}
export const sameProfile=(a:Registration,b:Registration)=>['fullName','dateOfBirth','sex','phone','email','address'].every(k=>a[k as keyof Registration]===b[k as keyof Registration]);
