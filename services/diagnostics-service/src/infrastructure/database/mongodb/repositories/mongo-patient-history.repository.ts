import {ObjectId,GridFSBucket,type ClientSession} from 'mongodb';
import {db,col,transaction,hash} from '../connection.js';
import {DiagnosticResultContent} from '../../../../domain/value-objects/result-content.vo.js';
import {jsonResult,type HistoryResponse,type PatientHistoryRepository,type HistoryRequest} from '../../../../application/ports/patient-history.port.js';
import {missing,unavailable,pageResult,owns,READABLE_RESULT_STATUSES,type PatientScope} from '../../../../domain/patient-history.policy.js';
const published=[...READABLE_RESULT_STATUSES];
const types=['application/pdf','image/jpeg','image/png'];
const MAX=8*1024*1024;
const iso=(v:unknown)=>v instanceof Date&&Number.isFinite(+v)?v.toISOString():null;
export class MongoPatientHistoryRepository implements PatientHistoryRepository {
 async read(c:PatientScope,r:HistoryRequest):Promise<HistoryResponse>{
  const database=db();if(database.databaseName!=='shms_diagnostics')throw unavailable();
  const scope={facilityId:new ObjectId(c.facilityId),patientId:new ObjectId(c.patientId)};
  const filter={...scope,...(r.id?{_id:new ObjectId(r.id)}:{}),...(r.query.visitId?{visitId:new ObjectId(r.query.visitId)}:{})};
  const data=await transaction(async(s:ClientSession)=>{
   const opts={session:s,maxTimeMS:5000};
   const tasks=await col('diagnostic_tasks').find(filter,opts).sort({createdAt:-1,_id:-1}).skip(r.id?0:(r.query.page-1)*r.query.limit).limit(r.id?1:r.query.limit+1).toArray();
   if(r.id&&!tasks.length)throw missing();
   const items=[];
   for(const t of tasks){
    if(!owns(c,String(t.facilityId),String(t.patientId))||(r.id&&String(t._id)!==r.id)||(r.query.visitId&&String(t.visitId)!==r.query.visitId))throw unavailable();
    // An order and task must describe the same patient, visit and facility.
    const order=await col('diagnostic_orders').findOne({...scope,_id:t.orderId,visitId:t.visitId},opts);if(!order)throw unavailable();
    const summary={id:String(t._id),visitId:String(t.visitId),orderCode:String(order.orderCode),serviceName:String(t.serviceSnapshot?.name??''),serviceType:String(t.serviceSnapshot?.serviceType??''),status:String(t.status),paymentStatus:String(t.paymentStatus),createdAt:iso(t.createdAt),releasedAt:iso(t.releasedAt)};
    if(!r.id){items.push(summary);continue;}
    if(t.status!=='RELEASED'){if(r.attachmentId)throw missing();items.push({...summary,result:null});continue;}
    const result=await col('diagnostic_results').findOne({...scope,taskId:t._id,orderId:t.orderId,orderItemId:t.orderItemId,visitId:t.visitId,status:{$in:published}},opts);
    if(!result)throw unavailable();
    const v=await col('result_versions').findOne({facilityId:scope.facilityId,_id:result.latestVersionId,resultId:result._id,releasedAt:{$type:'date'},releasedBy:{$type:'objectId'}},opts);
    if(!v||!Array.isArray(v.attachmentIds)||v.attachmentIds.length>20||!v.attachmentIds.every((x:unknown)=>x instanceof ObjectId)||!iso(v.releasedAt)||!Number.isSafeInteger(v.versionNumber)||v.versionNumber<1||v.resultType!==t.serviceSnapshot?.serviceType||hash({content:v.content,attachmentIds:v.attachmentIds.map((x:ObjectId)=>x.toHexString())})!==v.contentHash)throw unavailable();
    const content=DiagnosticResultContent.parse(v.content).toSnapshot();
    const assets=await col('file_assets').find({facilityId:scope.facilityId,taskId:t._id,_id:{$in:v.attachmentIds},status:'READY'},opts).limit(21).toArray();
    const allowed=assets.filter(a=>types.includes(a.mime)&&typeof a.filename==='string'&&a.filename.length<=120&&!/[\x00-\x1f\x7f]/.test(a.filename)&&Number.isSafeInteger(a.size)&&a.size>0&&a.size<=MAX);
    if(r.attachmentId){
     const f=allowed.find(a=>String(a._id)===r.attachmentId);if(!f)throw missing();
     const stored=await database.collection('diagnostic_attachments.files').findOne({_id:f._id,'metadata.facilityId':scope.facilityId,'metadata.taskId':t._id,'metadata.mime':f.mime,length:f.size},opts);if(!stored)throw missing();
     return {file:{id:f._id,mime:String(f.mime),filename:String(f.filename),size:Number(f.size)}};
    }
    items.push({...summary,patient:{patientCode:c.patientCode,fullName:c.fullName},result:{status:result.status,versionNumber:v.versionNumber,releasedAt:iso(v.releasedAt),conclusion:content.conclusion,items:content.items,attachments:allowed.map(a=>({id:String(a._id),filename:String(a.filename),mime:String(a.mime),size:Number(a.size)}))}});
   }
   return {json:r.id?items[0]:pageResult(items,r.query)};
  },true);
  if('file' in data&&data.file){
   const f=data.file,stream=new GridFSBucket(database,{bucketName:'diagnostic_attachments'}).openDownloadStream(f.id);
   const chunks:Buffer[]=[];let n=0;const timer=setTimeout(()=>stream.destroy(Error('FILE_TIMEOUT')),10000);timer.unref();
   try{for await(const raw of stream){const b=Buffer.from(raw);n+=b.length;if(n>MAX||n>f.size){stream.destroy();throw unavailable();}chunks.push(b);}}finally{clearTimeout(timer);stream.destroy();}
   if(n!==f.size)throw unavailable();const bytes=Buffer.concat(chunks);
   const valid=f.mime==='application/pdf'?bytes.subarray(0,5).toString()==='%PDF-':f.mime==='image/png'?bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')):bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
   if(!valid)throw unavailable();
   // Recheck the current released attachment membership after the bounded file read.
   const still=await transaction(async s=>{const t=await col('diagnostic_tasks').findOne({...scope,_id:new ObjectId(r.id!),status:'RELEASED'},{session:s});if(!t)return false;const result=await col('diagnostic_results').findOne({...scope,taskId:t._id,visitId:t.visitId,orderId:t.orderId,orderItemId:t.orderItemId,status:{$in:published}},{session:s});if(!result)return false;const version=await col('result_versions').findOne({facilityId:scope.facilityId,_id:result.latestVersionId,resultId:result._id,attachmentIds:f.id,releasedAt:{$type:'date'},releasedBy:{$type:'objectId'}},{session:s});const asset=await col('file_assets').findOne({facilityId:scope.facilityId,_id:f.id,taskId:t._id,status:'READY',mime:f.mime,size:f.size},{session:s});return !!version&&!!asset;},true);
   if(!still)throw missing();return {type:'file',mime:f.mime,filename:f.filename,bytes};
  }
  return jsonResult(data.json);
 }
}
