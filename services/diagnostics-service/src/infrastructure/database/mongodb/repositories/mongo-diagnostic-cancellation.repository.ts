import { ObjectId, type ClientSession } from 'mongodb';
import { col, transaction, AppError, now, requireRow } from '../connection.js';
import { parseCommand, parseProof, sameCommand, signature, validKey, type CancellationProof } from '../../../../domain/diagnostic-cancellation.contract.js';
export async function refreshOrderStatus(s:ClientSession,facilityId:ObjectId,orderId:ObjectId){
 const filter={facilityId,orderId};
 const total=await col('diagnostic_tasks').countDocuments(filter,{session:s});
 const cancelled=await col('diagnostic_tasks').countDocuments({...filter,status:'CANCELLED'},{session:s});
 const released=await col('diagnostic_tasks').countDocuments({...filter,status:'RELEASED'},{session:s});
 if(!total)throw new AppError('ORDER_INCONSISTENT','Chỉ định không có tác vụ',409);
 const status=cancelled===total?'CANCELLED':released+cancelled===total?'COMPLETED':released+cancelled>0?'PARTIALLY_COMPLETED':'SUBMITTED';
 await col('diagnostic_orders').updateOne({_id:orderId,facilityId},{$set:{status,updatedAt:now()},$inc:{version:1}},{session:s});
}
export async function cancelDiagnosticTask(raw:unknown){
 const key=process.env.DIAGNOSTIC_CANCEL_PROOF_KEY;
 if(!validKey(key)||key.toLowerCase()===process.env.DIAGNOSTIC_CANCEL_S3_S4_KEY?.toLowerCase())throw new AppError('CANCELLATION_DISABLED','Chưa cấu hình khóa chứng minh hủy CLS',503);
 let cmd;try{cmd=parseCommand(raw);}catch{throw new AppError('INVALID_CANCELLATION','Dữ liệu hủy không hợp lệ',400);}
 const f=new ObjectId(cmd.facilityId),o=new ObjectId(cmd.orderId);
 return transaction(async s=>{
   const t=requireRow(await col('diagnostic_tasks').findOne({facilityId:f,orderId:o,orderItemId:cmd.orderItemId,visitId:new ObjectId(cmd.visitId),patientId:new ObjectId(cmd.patientId),doctorId:new ObjectId(cmd.doctorId),serviceId:new ObjectId(cmd.serviceId)},{session:s}));
   if(t.status==='CANCELLED'){
     let p:CancellationProof;try{p=parseProof(t.cancellationProof);}catch{throw new AppError('CANCELLATION_PROOF_INVALID','Bằng chứng hủy không hợp lệ',409);}
     if(!sameCommand(p,cmd)||p.taskId!==t._id.toHexString())throw new AppError('CANCELLATION_CONFLICT','Yêu cầu hủy đã tồn tại với dữ liệu khác',409);
     return {proof:p,mac:signature(p,key)};
   }
   if(!['REQUESTED','ACCEPTED'].includes(t.status)||t.startedAt!==null||t.performedAt!==null||t.releasedAt!==null)throw new AppError('CANCELLATION_NOT_ALLOWED','CLS đã bắt đầu hoặc hoàn thành, không thể hủy thông thường',409);
   if(await col('diagnostic_results').findOne({facilityId:f,taskId:t._id},{session:s}))throw new AppError('CANCELLATION_NOT_ALLOWED','Đã có dữ liệu kết quả CLS',409);
   if(!Number.isSafeInteger(t.version)||t.version>=2147483647)throw new AppError('VERSION_CONFLICT','Version tác vụ không hợp lệ',409);
   const p:CancellationProof={...cmd,taskId:t._id.toHexString(),cancelledAt:now().toISOString(),status:'CANCELLED'};
   const result=await col('diagnostic_tasks').updateOne({_id:t._id,facilityId:f,version:t.version,status:t.status,startedAt:null},{$set:{status:'CANCELLED',cancellationProof:p,updatedAt:new Date(p.cancelledAt)},$inc:{version:1}},{session:s});
   if(result.modifiedCount!==1)throw new AppError('VERSION_CONFLICT','Tác vụ đã thay đổi',409);
   // Preserve room/assignee/history; ACCEPTED has not incremented room_runtime.
   await refreshOrderStatus(s,f,o);
   await col('audit_events').insertOne({_id:new ObjectId(),facilityId:f,actorId:new ObjectId(cmd.actorId),staffId:new ObjectId(cmd.doctorId),action:'DIAGNOSTIC_TASK_CANCELLED',targetId:p.taskId,metadata:{cancellationId:cmd.cancellationId,reason:cmd.reason},occurredAt:new Date(p.cancelledAt)},{session:s});
   return {proof:p,mac:signature(p,key)};
 });
}
