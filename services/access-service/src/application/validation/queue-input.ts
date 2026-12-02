import type { QueueAction, QueueStatus } from '../../domain/queue/queue-entry.js';
import { QUEUE_STATUSES } from '../../domain/queue/queue-entry.js';
import type { QueueCommand, QueueQuery } from '../ports/queue.repository.js';
import { strictObject, expectedVersion } from './doctor-schedule-input.js';
import { mutationId } from './catalog-mutation.js';
import { dateNumber } from '../../domain/scheduling/doctor-schedule.js';
import { CatalogError } from '../errors/catalog.error.js';
function bad(message:string):never {throw new CatalogError('INVALID_INPUT',message);}
function date(value:unknown):string {
  if(typeof value!=='string')bad('Cần serviceDate YYYY-MM-DD');
  try{dateNumber(value);}catch{bad('serviceDate không hợp lệ');}return value;
}
export function parseQueueCommand(action:QueueAction,id:unknown,input:unknown,key:unknown):QueueCommand {
  const allowed=action==='PAUSE_FOR_RESULTS'||action==='RESUME_AFTER_RESULTS'?['expectedVersion']:action==='COMPLETE_SERVICE'?['expectedVersion','expectedVisitVersion']:action==='CALL_NEXT'?['serviceDate']:action==='MARK_ABSENT'||action==='ENQUEUE'?['expectedVersion','reason']:['expectedVersion'];
  const b=strictObject(input,allowed);
  if(typeof key!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(key))bad('Cần Idempotency-Key UUIDv4; giữ key/body khi gửi lại');
  const c:QueueCommand={action,targetId:mutationId(id),idempotencyKey:key.toLowerCase()};
  if(action==='CALL_NEXT')c.serviceDate=date(b.serviceDate);else c.expectedVersion=expectedVersion(b.expectedVersion);
  if(action==='COMPLETE_SERVICE'){
    const version=b.expectedVisitVersion;
    if(typeof version!=='number'||!Number.isSafeInteger(version)||version<0||version>2147483646){
      bad('expectedVisitVersion phải là số nguyên 0–2147483646');
    }
    c.expectedVisitVersion=version;
  }
  if(b.reason!==undefined){
    if(typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>1000||/[\u0000-\u001f]/.test(b.reason))bad('Lý do cần 1–1000 ký tự hợp lệ');
    c.reason=b.reason.trim();
  }
  if(action==='MARK_ABSENT'&&!c.reason)bad('Đánh dấu vắng cần lý do');
  return c;
}
export function parseQueueQuery(input:unknown,room=false):QueueQuery {
  const b=strictObject(input,room?['serviceDate','status','page','limit']:['page','limit']);
  function number(v:unknown,fallback:number,max:number){
    if(v===undefined)return fallback;
    if(typeof v!=='string'||!/^([1-9]\d*)$/.test(v)||Number(v)>max)bad('page/limit không hợp lệ');return Number(v);
  }
  const q:QueueQuery={page:number(b.page,1,1000),limit:number(b.limit,20,50)};
  if(room)q.serviceDate=date(b.serviceDate);
  if(b.status!==undefined){if(!(QUEUE_STATUSES as readonly unknown[]).includes(b.status))bad('Trạng thái hàng đợi không hợp lệ');q.status=b.status as QueueStatus;}
  return q;
}
// SHMS Clinical Pause Resume patch: v1
