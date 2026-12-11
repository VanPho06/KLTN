import {ObjectId} from 'mongodb';
import {col,scope} from '../connection.js';
import type {Actor} from '../../../../application/dto/actor.dto.js';
import {DiagnosticError} from '../../../../domain/errors.js';
const ID=/^[a-f0-9]{24}$/;
const hex=(v:unknown)=>v instanceof ObjectId?v.toHexString():null;
export async function diagnosticDisplayReferences(a:Actor,token:string,kind:'tasks'|'orders'|'shifts',raw:unknown){
 const b=raw as {ids?:unknown}|null;
 if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==1||!Array.isArray(b.ids)||b.ids.length<1||b.ids.length>100||!b.ids.every(x=>typeof x==='string'&&ID.test(x))||new Set(b.ids).size!==b.ids.length)throw new DiagnosticError('INVALID_INPUT','Danh sách tham chiếu không hợp lệ',400);
 const table=kind==='tasks'?'diagnostic_tasks':kind==='orders'?'diagnostic_orders':'diagnostic_room_shifts';
 const rows=await col(table).find({...scope(a),_id:{$in:b.ids.map(x=>new ObjectId(x))}},{projection:{_id:1,patientId:1,doctorId:1,assignedTo:1,staffId:1,orderId:1,orderCode:1},maxTimeMS:3000}).toArray();
 const unique=(v:(string|null)[])=>[...new Set(v.filter((x):x is string=>x!==null))];
 const patientIds=kind==='shifts'?[]:unique(rows.map(r=>hex(r.patientId)));
 const staffIds=unique(rows.flatMap(r=>kind==='shifts'?[hex(r.staffId)]:[hex(r.doctorId),hex(r.assignedTo)]));
 const orderIds=kind==='tasks'?unique(rows.map(r=>hex(r.orderId))):[];
 const orders=await col('diagnostic_orders').find({...scope(a),_id:{$in:orderIds.map(x=>new ObjectId(x))}},{projection:{_id:1,orderCode:1},maxTimeMS:3000}).toArray();
 const records=[...orders,...(kind==='orders'?rows:[])].filter(x=>typeof x.orderCode==='string').map(x=>({id:hex(x._id),name:x.orderCode,code:''}));
 const key=process.env.IAM_S4_SHARED_KEY??'';const base=process.env.IAM_BASE_URL??'http://127.0.0.1:3001';
 let response:Response;try{response=await fetch(new URL('/internal/s4/display-references',base),{method:'POST',headers:{Authorization:'Bearer '+token,'X-SHMS-Service-Key':key,'Content-Type':'application/json'},body:JSON.stringify({permission:kind==='shifts'?'dia.catalog.read':'dia.order.read',facilityId:a.facilityId,patientIds,staffIds}),redirect:'error',signal:AbortSignal.timeout(5000)});}catch{throw new DiagnosticError('DISPLAY_REFERENCES_UNAVAILABLE','Chưa tra được tên từ S1',503);}
 if(!response.ok)throw new DiagnosticError('DISPLAY_REFERENCES_UNAVAILABLE','Chưa tra được tên từ S1',503);
 const result=await response.json();return {...result.data,records};
}
