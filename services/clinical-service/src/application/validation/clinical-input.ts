import { ClinicalError } from '../errors/clinical.error.js';
export function object(value:unknown,keys:readonly string[]):Record<string,unknown> {
  if(!value||typeof value!=='object'||Array.isArray(value))throw new ClinicalError('INVALID_INPUT','Cần JSON object');
  if(Object.keys(value).some(k=>!keys.includes(k)))throw new ClinicalError('INVALID_INPUT','Có trường không được phép');
  return value as Record<string,unknown>;
}
export function id(value:unknown):string {
  if(typeof value!=='string'||!/^[a-f0-9]{24}$/i.test(value))throw new ClinicalError('INVALID_INPUT','ID phải là 24 ký tự hex');
  return value.toLowerCase();
}
export function openInput(value:unknown):number {
  const version=object(value,['expectedVisitVersion']).expectedVisitVersion;
  if(typeof version!=='number'||!Number.isSafeInteger(version)||version<0||version>2147483647)throw new ClinicalError('INVALID_INPUT','expectedVisitVersion phải là số nguyên không âm trong Int32');
  return version;
}
