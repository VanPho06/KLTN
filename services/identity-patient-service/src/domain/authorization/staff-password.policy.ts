import { randomInt } from 'node:crypto';
import { Buffer } from 'node:buffer';
export const TEMPORARY_PASSWORD_TTL_MS = 24 * 60 * 60 * 1000;
export const TEMPORARY_PASSWORD_PATTERN = /^[0-9]{12}$/;
export function generateTemporaryPassword(draw:(max:number)=>number=randomInt):string {
  const digits=Array.from({length:12},()=>{const n=draw(10);if(!Number.isInteger(n)||n<0||n>9)throw Error('INVALID_RANDOM_DRAW');return String(n);});
  return digits.join('');
}
export function personalPasswordValid(value:unknown):value is string {
  return typeof value==='string'&&[...value].length>=12&&Buffer.byteLength(value,'utf8')<=72&&!value.includes('\u0000');
}
export function mayResetStaff(actorId:string,targetId:string,job:string,staffStatus:string,accountStatus:string):boolean {
  return actorId!==targetId&&['DOCTOR','NURSE','RECEPTIONIST','TECHNICIAN','CASHIER','PHARMACIST','OTHER'].includes(job)&&staffStatus==='ACTIVE'&&accountStatus==='ACTIVE';
}
export function versionValid(v:unknown):v is number {return typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<Number.MAX_SAFE_INTEGER;}
export function reasonValid(v:unknown):v is string {return typeof v==='string'&&v.trim().length>=3&&v.trim().length<=500&&!/[\u0000-\u001f\u007f]/u.test(v);}
export function temporaryUsable(required:boolean,expires:Date|null,now:Date):boolean {return !required||(expires instanceof Date&&Number.isFinite(expires.getTime())&&expires.getTime()>now.getTime());}
