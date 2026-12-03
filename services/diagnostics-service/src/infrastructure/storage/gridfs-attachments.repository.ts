import {ObjectId,GridFSBucket} from 'mongodb';
import {workflowAttachmentAllowed} from '../../domain/workflow-attachment-policy.js';
import type {Actor} from '../../application/dto/actor.dto.js';
import {AppError,oid,int,obj,str,hex,N,now,scope,col,db,requireRow} from '../database/mongodb/connection.js';
export async function upload(a: Actor, taskId: string, bytes: Buffer, mime: string, fileName: string) { const t = requireRow(await col('diagnostic_tasks').findOne({ ...scope(a), _id: oid(taskId) })); if(!t.assignedTo?.equals(N(a.staffId)))
    throw new AppError('FORBIDDEN','Chỉ nhân viên thực hiện mới được tải tệp lên',403);
    if (!['IN_PROGRESS', 'RESULT_READY'].includes(t.status))
    throw new AppError('INVALID_TASK_STATE', 'Chỉ upload khi đang thực hiện hoặc chờ công bố'); if (bytes.length < 1 || bytes.length > 8 * 1024 * 1024)
    throw new AppError('INVALID_FILE', 'Tệp tối đa 8MB', 413); const kind = mime === 'application/pdf' ? bytes.subarray(0, 5).toString() === '%PDF-' : mime === 'image/png' ? bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) : mime === 'image/jpeg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 : false; if (!kind)
    throw new AppError('INVALID_FILE', 'Định dạng PDF/JPEG/PNG không hợp lệ', 415); const assetId = new ObjectId(), name = str(fileName, 'filename', 120), bucket = new GridFSBucket(db(), { bucketName: 'diagnostic_attachments' }); await new Promise<void>((resolve, reject) => { const stream = bucket.openUploadStream(name, { id: assetId, metadata: { facilityId: N(a.facilityId), taskId: t._id, mime } }); stream.on('error', reject); stream.on('finish', () => resolve()); stream.end(bytes); }); await col('file_assets').insertOne({ _id: assetId, ...scope(a), taskId: t._id, filename: name, mime, size: bytes.length, status: 'READY', createdAt: now() }); return { attachmentId: assetId.toHexString(), filename: name, mime, size: bytes.length }; }
export async function downloadForTask(a:Actor,taskId:string,id:string,versionId?:string){
 const task=requireRow(await col('diagnostic_tasks').findOne({...scope(a),_id:oid(taskId)}));
 const f=requireRow(await col('file_assets').findOne({...scope(a),_id:oid(id),taskId:task._id,status:'READY'}));
 const r=await col('diagnostic_results').findOne({...scope(a),taskId:task._id});
 const assigned=!!task.assignedTo?.equals(N(a.staffId));
 let linked=false;
 if(r){
   if(versionId||task.status!=='IN_PROGRESS'){
     const v=await col('result_versions').findOne({...scope(a),_id:versionId?oid(versionId):r.latestVersionId,resultId:r._id});
     linked=!!v&&Array.isArray(v.attachmentIds)&&v.attachmentIds.some((x:ObjectId)=>x.equals(f._id));
   }else linked=Array.isArray(r.attachmentIds)&&r.attachmentIds.some((x:ObjectId)=>x.equals(f._id));
 }
 if(!workflowAttachmentAllowed(a.permission,task.status,assigned,linked,!!versionId))throw new AppError('FORBIDDEN','Không có quyền xem tệp của tác vụ hoặc phiên bản này',403);
 return {file:{mime:String(f.mime),filename:String(f.filename)},stream:new GridFSBucket(db(),{bucketName:'diagnostic_attachments'}).openDownloadStream(f._id)};
}
export async function download(a: Actor, id: string) { const f = requireRow(await col('file_assets').findOne({ ...scope(a), _id: oid(id), status: 'READY' })); const t = requireRow(await col('diagnostic_tasks').findOne({ ...scope(a), _id: f.taskId })); const r = await col('diagnostic_results').findOne({ ...scope(a), taskId: t._id }); if (!r || !['RELEASED', 'AMENDED'].includes(r.status))
    throw new AppError('ATTACHMENT_NOT_RELEASED', 'Tệp chưa được công bố', 403); const owner = await col('diagnostic_orders').findOne({ ...scope(a), _id: t.orderId, doctorId: N(a.staffId) }); if (!owner)
    throw new AppError('FORBIDDEN', 'Không phải bác sĩ chỉ định', 403); const v = await col('result_versions').findOne({ ...scope(a), _id: r.latestVersionId }); if (!v || !v.attachmentIds.some((x: ObjectId) => x.equals(f._id)))
    throw new AppError('ATTACHMENT_NOT_LINKED', 'Không có tệp trong phiên bản hiện hành', 404); return { file: {mime:String(f.mime),filename:String(f.filename)}, stream: new GridFSBucket(db(), { bucketName: 'diagnostic_attachments' }).openDownloadStream(f._id) }; }
