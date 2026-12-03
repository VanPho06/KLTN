import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
export interface CancellationCommand {
 facilityId:string; visitId:string; patientId:string; orderId:string; orderItemId:string;
 serviceId:string; doctorId:string; actorId:string; cancellationId:string; reason:string;
}
export interface CancellationProof extends CancellationCommand { taskId:string; cancelledAt:string; status:'CANCELLED'; }
const id=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{24}$/.test(x);
const item=(x:unknown):x is string=>typeof x==='string'&&x.length>0&&x.length<=80&&!/[\u0000-\u001f\u007f]/.test(x);
export const reasonValid=(x:unknown):x is string=>typeof x==='string'&&x===x.trim()&&x.length>=3&&x.length<=500&&!/[\u0000-\u001f\u007f]/.test(x);
export const cancellationId=(f:string,o:string,i:string)=>createHash('sha256').update(JSON.stringify(['shms:diagnostic-cancel:v1',f,o,i])).digest('hex').slice(0,24);
export function parseCommand(raw:unknown, proof=false):CancellationCommand {
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('INVALID_CANCELLATION');
 const x=raw as CancellationCommand;
 const allowed=['facilityId','visitId','patientId','orderId','orderItemId','serviceId','doctorId','actorId','cancellationId','reason',...(proof?['taskId','cancelledAt','status']:[])];
 if(Object.keys(x).length!==allowed.length||Object.keys(x).some(k=>!allowed.includes(k))||![x.facilityId,x.visitId,x.patientId,x.orderId,x.serviceId,x.doctorId,x.actorId,x.cancellationId].every(id)||!item(x.orderItemId)||!reasonValid(x.reason)||x.cancellationId!==cancellationId(x.facilityId,x.orderId,x.orderItemId))throw Error('INVALID_CANCELLATION');
 return {facilityId:x.facilityId,visitId:x.visitId,patientId:x.patientId,orderId:x.orderId,orderItemId:x.orderItemId,serviceId:x.serviceId,doctorId:x.doctorId,actorId:x.actorId,cancellationId:x.cancellationId,reason:x.reason};
}
export function parseProof(raw:unknown):CancellationProof {
 const cmd=parseCommand(raw,true),p=raw as CancellationProof;
 if(!id(p.taskId)||p.status!=='CANCELLED'||typeof p.cancelledAt!=='string'||!Number.isFinite(Date.parse(p.cancelledAt))||new Date(p.cancelledAt).toISOString()!==p.cancelledAt)throw Error('INVALID_CANCELLATION_PROOF');
 return {...cmd,taskId:p.taskId,cancelledAt:p.cancelledAt,status:'CANCELLED'};
}
export const sameCommand=(a:CancellationCommand,b:CancellationCommand)=>JSON.stringify(parseCommand(a, 'taskId' in a))===JSON.stringify(parseCommand(b,'taskId' in b));
export const validKey=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/i.test(v);
export function signature(p:CancellationProof,key:string){if(!validKey(key))throw Error('INVALID_CANCELLATION_KEY');return createHmac('sha256',Buffer.from(key,'hex')).update('shms:diagnostic-cancellation-proof:v1\0').update(JSON.stringify(parseProof(p))).digest('hex');}
export function keyMatches(expected:unknown,provided:unknown){return validKey(expected)&&validKey(provided)&&timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(provided,'hex'));}
export function proofMatches(p:CancellationProof,key:unknown,mac:unknown){return validKey(key)&&keyMatches(signature(p,key),mac);}
