import { Types, type Connection, type mongo } from 'mongoose';
import { ClinicalError } from '../../../application/errors/clinical.error.js';
import type { ClinicalContext } from '../../../application/ports/clinical-context.port.js';
import type { DiagnosticOrderDocument } from './models/diagnostic-order.model.js';
import type { ClinicalRecordDocument } from './models/clinical-record.model.js';
import { diagnosticOrderView } from './diagnostic-order-data.js';
import { lockDiagnosticResults } from './diagnostic-result-guard.js';
import { cancellationId, parseCommand, parseProof, sameCommand, reasonValid, validKey, proofMatches, type CancellationCommand, type CancellationProof } from '../../../domain/diagnostic-cancellation.contract.js';
export interface CancellationRow {
 _id:Types.ObjectId; facilityId:Types.ObjectId; visitId:Types.ObjectId; orderId:Types.ObjectId;
 patientId:Types.ObjectId; doctorId:Types.ObjectId; orderItemId:string; command:CancellationCommand;
 status:'REQUESTED'|'REJECTED'|'CANCELLED'; proof:CancellationProof|null; mac:string|null;
 settlementStatus:'PENDING'|'WAITING_REFUND'|'COMPLETED'|'RECONCILIATION_REQUIRED';
 updatedAt:Date; createdAt:Date;
}
const tx={readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000} as const;
const fail=(message:string)=>new ClinicalError('CLINICAL_UNAVAILABLE',message);
function dbOf(connection:Connection):mongo.Db{const db=connection.db;if(!db||db.databaseName!=='shms_clinical')throw fail('Storage S3 chưa sẵn sàng');return db;}
async function call(base:string,path:string,key:string,body:unknown){
 const url=new URL(path,base); if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw fail('URL dịch vụ không hợp lệ');
 const r=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),headers:{'content-type':'application/json','x-shms-cancellation-key':key},body:JSON.stringify(body)});
 if(!r.headers.get('content-type')?.includes('application/json')||!r.body)throw fail('Phản hồi dịch vụ hủy không hợp lệ');
 const reader=r.body.getReader(),chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const x=await reader.read();if(x.done)break;size+=x.value.length;if(size>32768){await reader.cancel();throw fail('Phản hồi hủy quá lớn');}chunks.push(x.value);}}finally{reader.releaseLock();}
 const result=JSON.parse(Buffer.concat(chunks).toString('utf8')) as {data?:unknown;error?:{code?:string}};
 if(!r.ok){if(r.status===409&&result.error?.code==='CANCELLATION_NOT_ALLOWED')throw new ClinicalError('INVALID_RECORD_STATE','CLS đã bắt đầu hoặc có kết quả, không thể hủy');throw fail('Chưa xác định được kết quả xử lý hủy; thử lại cùng yêu cầu.');}
 return result.data;
}
export async function cancelDiagnosticItem(connection:Connection,c:ClinicalContext,orderId:string,itemId:string,reason:unknown){
 const s4key=process.env.DIAGNOSTIC_CANCEL_S3_S4_KEY,s6key=process.env.DIAGNOSTIC_CANCEL_S3_S6_KEY,proofKey=process.env.DIAGNOSTIC_CANCEL_PROOF_KEY;
 if(!validKey(s4key)||!validKey(s6key)||!validKey(proofKey)||new Set([s4key,s6key,proofKey].map(k=>k.toLowerCase())).size!==3)throw fail('Chưa cấu hình khóa riêng cho hủy CLS');
 const db=dbOf(connection), f=new Types.ObjectId(c.actor.facilityId),v=new Types.ObjectId(c.visit.id),o=new Types.ObjectId(orderId),p=new Types.ObjectId(c.visit.patientId),doctor=new Types.ObjectId(c.actor.staffId);
 const cid=cancellationId(c.actor.facilityId,orderId,itemId),rid=new Types.ObjectId(cid),rows=db.collection<CancellationRow>('diagnostic_cancellations');
 const scope={_id:rid,facilityId:f,visitId:v,orderId:o,orderItemId:itemId,patientId:p,doctorId:doctor};
 const request=await connection.transaction(async session=>{
   await lockDiagnosticResults(db,session,c.actor.facilityId,c.visit.id);
   const existing=await rows.findOne(scope,{session});
   if(existing){if(reason!==undefined&&reason!==existing.command.reason)throw new ClinicalError('IDEMPOTENCY_CONFLICT','Thử lại cùng lý do hủy');if(existing.command.actorId!==c.actor.accountId)throw new ClinicalError('FORBIDDEN','Chỉ tài khoản đã yêu cầu được thử lại');return existing;}
   if(!reasonValid(reason))throw new ClinicalError('INVALID_INPUT','Lý do hủy từ 3 đến 500 ký tự, không chứa ký tự điều khiển');
   if(!['IN_EXAMINATION','WAITING_RESULTS'].includes(c.visit.status))throw new ClinicalError('INVALID_VISIT_STATE','Lượt khám không cho phép hủy chỉ định mới');
   const record=await db.collection<ClinicalRecordDocument>('clinical_records').findOne({facilityId:f,visitId:v,patientId:p},{session});
   if(!record||!['DRAFT','IN_PROGRESS'].includes(record.status)||record.latestSignedVersionId||record.signedAt||record.signedBy)throw new ClinicalError('INVALID_RECORD_STATE','Phiếu khám không còn cho phép hủy');
   const order=await db.collection<DiagnosticOrderDocument>('diagnostic_orders').findOne({_id:o,facilityId:f,visitId:v,patientId:p,clinicalRecordId:record._id},{session});
   if(!order)throw new ClinicalError('DIAGNOSTIC_ORDER_NOT_FOUND','Không tìm thấy chỉ định');
   const view=await diagnosticOrderView(order,c),item=view.items.find(x=>x.itemId===itemId);
   if(view.doctorId!==c.actor.staffId||!item)throw new ClinicalError('FORBIDDEN','Chỉ định không thuộc bác sĩ hoặc dịch vụ không tồn tại');
   const command=parseCommand({facilityId:c.actor.facilityId,visitId:c.visit.id,patientId:c.visit.patientId,orderId,orderItemId:itemId,serviceId:item.serviceId,doctorId:c.actor.staffId,actorId:c.actor.accountId,cancellationId:cid,reason});
   const row:CancellationRow={...scope,command,status:'REQUESTED',proof:null,mac:null,settlementStatus:'PENDING',createdAt:new Date(),updatedAt:new Date()};
   await rows.insertOne(row,{session});return row;
 },tx);
 if(request.status==='REJECTED')throw new ClinicalError('INVALID_RECORD_STATE','CLS đã bắt đầu hoặc có kết quả; không thể hủy');
 let proof=request.proof,mac=request.mac;
 if(!proof||!mac){
   let r:unknown;
   try{r=await call(process.env.DIAGNOSTICS_BASE_URL??'http://127.0.0.1:3004','/internal/s3/diagnostic-cancellations',s4key,request.command);}catch(e){if(e instanceof ClinicalError){if(e.code==='INVALID_RECORD_STATE')await connection.transaction(async session=>{await rows.updateOne({...scope,status:'REQUESTED'},{$set:{status:'REJECTED',updatedAt:new Date()}},{session});},tx);throw e;}throw fail('Chưa nhận được xác nhận S4; thử lại cùng yêu cầu');}
   const envelope=r as {proof?:unknown;mac?:unknown};
   try{proof=parseProof(envelope?.proof);if(!sameCommand(proof,request.command)||typeof envelope.mac!=='string'||!proofMatches(proof,proofKey,envelope.mac))throw Error('binding');mac=envelope.mac;}catch{throw fail('S4 trả bằng chứng hủy không hợp lệ');}
   const acceptedProof=proof,acceptedMac=mac;
   await connection.transaction(async session=>{
     await lockDiagnosticResults(db,session,c.actor.facilityId,c.visit.id);
     const existing=await rows.findOne(scope,{session});
     if(!existing||!sameCommand(existing.command,acceptedProof))throw new ClinicalError('DIAGNOSTIC_DATA_INCONSISTENT','Yêu cầu hủy không khớp');
     if(existing.status==='CANCELLED'){if(JSON.stringify(existing.proof)!==JSON.stringify(acceptedProof)||existing.mac!==acceptedMac)throw new ClinicalError('DIAGNOSTIC_DATA_INCONSISTENT','Bằng chứng hủy thay đổi');return;}
     await rows.updateOne({...scope,status:'REQUESTED'},{$set:{status:'CANCELLED',proof:acceptedProof,mac:acceptedMac,updatedAt:new Date()}},{session});
   },tx);
 }
 if(!proof||!mac||!proofMatches(proof,proofKey,mac)||!sameCommand(proof,request.command))throw fail('Bằng chứng hủy S4 không hợp lệ');
 // Clinical completion is based on the committed S4 proof; financial handling can be retried independently.
 try{
   const data=await call(process.env.BILLING_BASE_URL??'http://127.0.0.1:3006','/internal/s3/diagnostic-cancellations',s6key,{proof,mac}) as {cancellationId?:string;status?:CancellationRow['settlementStatus'];requestedAmount?:number;refundedAmount?:number;invoiceId?:string|null};
   if(!data||data.cancellationId!==cid||!data.status||!['WAITING_REFUND','COMPLETED','RECONCILIATION_REQUIRED'].includes(data.status))throw Error('Invalid billing response');
   const settlementStatus = data.status;

await connection.transaction(async session => {
    await rows.updateOne(
        {
            ...scope,
            status: 'CANCELLED',
            settlementStatus: { $ne: 'COMPLETED' }
        },
        {
            $set: {
                settlementStatus,
                updatedAt: new Date()
            }
        },
        { session }
    );
}, tx);
   return {cancellationId:cid,status:'CANCELLED',settlementStatus:data.status,invoiceId:data.invoiceId??null,requiredRefundAmount:data.requestedAmount??0,completedRefundAmount:data.refundedAmount??0};
 }catch{return {cancellationId:cid,status:'CANCELLED',settlementStatus:'PENDING',message:'CLS đã hủy; S6 chưa xác nhận. Thử lại cùng yêu cầu.'};}
}
