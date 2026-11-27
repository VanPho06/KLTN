import {randomUUID} from 'node:crypto';
import {ObjectId} from 'mongodb';
import type {OutboxLease,OutboxRepository} from '../../../../application/ports/outbox.port.js';
import {col} from '../connection.js';
export class MongoOutboxRepository implements OutboxRepository{
 async claim():Promise<OutboxLease|null>{
  const token=randomUUID(),at=new Date();
  const row=await col('outbox_events').findOneAndUpdate({
    $or:[{status:{$in:['PENDING','FAILED']},nextAttemptAt:{$lte:at}},
      {status:'PROCESSING',leaseUntil:{$lte:at}}]
  },{$set:{status:'PROCESSING',leaseToken:token,leaseUntil:new Date(Date.now()+60_000),updatedAt:at},
     $inc:{attempts:1}}, {sort:{createdAt:1},returnDocument:'after'});
  return row?{id:row._id.toHexString(),token,attempts:row.attempts,event:row.event}:null;
 }
 async published(lease:OutboxLease){
  const r=await col('outbox_events').updateOne({_id:new ObjectId(lease.id),leaseToken:lease.token,status:'PROCESSING',leaseUntil:{$gt:new Date()}},
   {$set:{status:'PUBLISHED',publishedAt:new Date(),leaseToken:null,leaseUntil:null,updatedAt:new Date()}});
  if(r.modifiedCount!==1)throw new Error('S4_OUTBOX_LEASE_LOST');
 }
 async failed(lease:OutboxLease,reason:string){
  const delay=Math.min(300_000,3000*2**Math.min(lease.attempts,6));
  await col('outbox_events').updateOne({_id:new ObjectId(lease.id),leaseToken:lease.token,status:'PROCESSING'},
   {$set:{status:lease.attempts>=15?'DEAD':'FAILED',nextAttemptAt:new Date(Date.now()+delay),leaseToken:null,leaseUntil:null,lastError:reason,updatedAt:new Date()}});
 }
}
