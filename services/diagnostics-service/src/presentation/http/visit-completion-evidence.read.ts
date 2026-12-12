import {ObjectId} from 'mongodb';
import {col,transaction,hash} from '../../infrastructure/database/mongodb/connection.js';
import {requireThat,CAP,type Binding,type Task} from './visit-completion-evidence.protocol.js';
const hex=(v:unknown)=>v instanceof ObjectId?v.toHexString():null;
export async function readDiagnosticsCompletionEvidence(b:Binding){
 return transaction(async session=>{
  const where={facilityId:new ObjectId(b.facilityId),visitId:new ObjectId(b.visitId)},opts={session,maxTimeMS:3000};
  const orders=await col('diagnostic_orders').find(where,opts).limit(CAP+1).toArray();
  const tasks=await col('diagnostic_tasks').find(where,opts).limit(CAP+1).toArray();
  const results=await col('diagnostic_results').find(where,opts).limit(CAP+1).toArray();
  requireThat([orders,tasks,results].every(a=>a.length<=CAP),'EVIDENCE_LIMIT');
  requireThat([...orders,...tasks,...results].every(x=>hex(x.patientId)===b.patientId)&&[...orders,...tasks].every(x=>hex(x.doctorId)===b.doctorId),'DIAGNOSTIC_SCOPE');
  const orderIds=new Set(orders.map(o=>hex(o._id))),taskIds=new Set(tasks.map(t=>hex(t._id)));
  requireThat(tasks.every(t=>orderIds.has(hex(t.orderId)))&&results.every(r=>taskIds.has(hex(r.taskId))),'DIAGNOSTIC_ORPHAN');
  const out:Task[]=[];const blockers=new Set<string>();
  for(const t of tasks){
   const taskId=hex(t._id)!,orderId=hex(t.orderId)!;
   const source=orders.find(o=>hex(o._id)===orderId);requireThat(source&&Array.isArray(source.items)&&source.items.filter((i:{itemId:unknown;serviceId:unknown})=>i.itemId===t.orderItemId&&i.serviceId===hex(t.serviceId)).length===1,'DIAGNOSTIC_TASK_SOURCE');
   const rs=results.filter(r=>hex(r.taskId)===taskId);requireThat(rs.length<=1,'DUPLICATE_RESULT');const r=rs[0];
   let resultVersionId:string|null=null,resultHash:string|null=null,cancellationId:string|null=null;
   if(t.status==='RELEASED'){
    if(!r||!['RELEASED','AMENDED'].includes(r.status)||hex(r.orderId)!==orderId||r.orderItemId!==t.orderItemId||!r.latestVersionId)throw Error('RESULT_BINDING');
    const v=await col('result_versions').findOne({facilityId:where.facilityId,_id:r.latestVersionId,resultId:r._id},opts);
    if(!v||!(v.releasedAt instanceof Date)||!Number.isFinite(+v.releasedAt)||!Array.isArray(v.attachmentIds)||v.contentHash!==hash({content:v.content,attachmentIds:v.attachmentIds.map(hex)}))throw Error('RESULT_INTEGRITY');
    if(r.criticalFlag===true&&(!(r.doctorAcknowledgedAt instanceof Date)||r.doctorAcknowledgedAt<v.releasedAt||hex(r.doctorAcknowledgedBy)!==b.doctorId))blockers.add('CRITICAL_RESULT_ACK_PENDING');
    requireThat(typeof r.criticalFlag==='boolean','RESULT_CRITICAL_FLAG');resultVersionId=hex(v._id);resultHash=v.contentHash;
   }else if(t.status==='CANCELLED'){
    if(r||!t.cancellationProof||t.cancellationProof.taskId!==taskId||t.cancellationProof.orderId!==orderId||t.cancellationProof.orderItemId!==t.orderItemId||t.cancellationProof.facilityId!==b.facilityId||t.cancellationProof.visitId!==b.visitId||t.cancellationProof.patientId!==b.patientId)throw Error('CANCELLATION_BINDING');
    cancellationId=t.cancellationProof.cancellationId;
   }else blockers.add('DIAGNOSTIC_TASK_OPEN');
   out.push({id:taskId,orderId,itemId:t.orderItemId,serviceId:hex(t.serviceId)!,status:t.status,requiresPayment:t.requiresPayment,paymentStatus:t.paymentStatus,resultVersionId,resultHash,cancellationId});
  }
  return {blockers:[...blockers],orders:orders.map(o=>({orderId:hex(o._id),contentHash:o.contentHash})),tasks:out};
 },true);
}
