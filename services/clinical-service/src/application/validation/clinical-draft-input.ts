import { DRAFT_FIELDS,type DraftContent } from '../../domain/clinical-record.js';
import type { SaveClinicalDraftCommand,DraftHistoryQuery } from '../ports/clinical-draft.types.js';
import { object } from './clinical-input.js';
import { ClinicalError } from '../errors/clinical.error.js';
function bad(message:string):never {throw new ClinicalError('INVALID_INPUT',message);}
function version(v:unknown,name:string,max:number):number {
  if(typeof v!=='number'||!Number.isSafeInteger(v)||v<0||v>max)bad(`${name} phải là số nguyên 0–${max}`);
  return v;
}
export function parseSaveDraft(input:unknown,key:unknown):SaveClinicalDraftCommand {
  const b=object(input,['expectedVersion','expectedVisitVersion','draftContent']);
  if(typeof key!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key))bad('Cần Idempotency-Key UUIDv4; giữ key/body khi gửi lại');
  const content=object(b.draftContent,DRAFT_FIELDS),draft={} as DraftContent;
  for(const field of DRAFT_FIELDS){
    const value=content[field];
    if(typeof value!=='string'||value.length>4000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))bad(`${field} phải là chuỗi tối đa 4000 ký tự, không chứa ký tự điều khiển`);
    // Preserve spaces/newlines exactly. Empty string intentionally clears a field.
    draft[field]=value;
  }
  return {expectedVersion:version(b.expectedVersion,'expectedVersion',2147483646),
    expectedVisitVersion:version(b.expectedVisitVersion,'expectedVisitVersion',2147483647),draftContent:draft,idempotencyKey:key.toLowerCase()};
}
export function parseDraftHistory(input:unknown):DraftHistoryQuery {
  const b=object(input,['page','limit']);
  function positive(v:unknown,defaultValue:number,max:number){
    if(v===undefined)return defaultValue;
    if(typeof v!=='string'||!/^([1-9]\d*)$/.test(v)||Number(v)>max)bad('page/limit không hợp lệ');return Number(v);
  }
  return {page:positive(b.page,1,1000),limit:positive(b.limit,20,50)};
}
