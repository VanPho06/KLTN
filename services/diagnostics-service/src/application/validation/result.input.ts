import { fail } from '../../domain/errors.js';
import { DiagnosticResultContent,type ResultContent } from '../../domain/value-objects/result-content.vo.js';
import {parseObjectId} from '../../domain/value-objects/object-id.vo.js';
import {plainObject,allowedKeys,boundedInteger} from '../../domain/value-objects/validation.vo.js';
import type {DraftResultInput} from '../dto/result.dto.js';
export const reportContent=(raw:unknown):ResultContent=>DiagnosticResultContent.parse(raw).toSnapshot();
export function draftResultInput(raw:unknown):DraftResultInput {
  const b=plainObject(raw);allowedKeys(b,['expectedVersion','expectedResultVersion','content','criticalFlag','attachmentIds']);
  if(typeof b.criticalFlag!=='boolean')fail('INVALID_INPUT','criticalFlag phải boolean',400);
  if(!Array.isArray(b.attachmentIds)||b.attachmentIds.length>20)fail('INVALID_INPUT','Giới hạn 20 tệp',400);
  const ids=b.attachmentIds.map(x=>parseObjectId(x,'attachmentId'));
  if(new Set(ids).size!==ids.length)fail('INVALID_INPUT','Tệp trùng',400);
  return {expectedVersion:boundedInteger(b.expectedVersion,'expectedVersion'),...(Object.hasOwn(b,'expectedResultVersion')?{expectedResultVersion:b.expectedResultVersion===null?null:boundedInteger(b.expectedResultVersion,'expectedResultVersion')}:{}) ,content:reportContent(b.content),criticalFlag:b.criticalFlag,attachmentIds:ids};
}
