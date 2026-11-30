import {randomUUID} from 'node:crypto';
import type {Db,ClientSession} from 'mongodb';
import {parsePharmacyEvent,type PharmacyDispensedEvent} from '@shms/clinical-events/pharmacy';
interface OutboxRow {_id:string;event:PharmacyDispensedEvent;status:'PENDING'|'PUBLISHED'|'DEAD';attempts:number;nextAttemptAt:Date;leaseUntil:Date;leaseToken:string|null;createdAt:Date;publishedAt:Date|null;lastError:string|null}
const table='pharmacy_outbox_events';
function rows(db:Db){if(db.databaseName!=='shms_pharmacy')throw Error('WRONG_DATABASE');return db.collection<OutboxRow>(table);}
export async function createPharmacyOutboxIndexes(db:Db){await rows(db).createIndex({status:1,nextAttemptAt:1,leaseUntil:1,_id:1});await rows(db).createIndex({'event.facilityId':1,status:1,createdAt:1});}
export async function enqueueDispensed(db:Db,session:ClientSession,event:PharmacyDispensedEvent){const e=parsePharmacyEvent(event),now=new Date(e.occurredAt);await rows(db).insertOne({_id:e.eventId,event:e,status:'PENDING',attempts:0,nextAttemptAt:now,leaseUntil:new Date(0),leaseToken:null,createdAt:now,publishedAt:null,lastError:null},{session});}
export async function publishPharmacyOne(db:Db,send:(event:PharmacyDispensedEvent)=>Promise<void>,now=new Date()):Promise<boolean>{
 const c=rows(db),token=randomUUID();const row=await c.findOneAndUpdate({status:'PENDING',nextAttemptAt:{$lte:now},leaseUntil:{$lte:now}},{$set:{leaseToken:token,leaseUntil:new Date(+now+60000)},$inc:{attempts:1}},{sort:{nextAttemptAt:1,_id:1},returnDocument:'after',writeConcern:{w:'majority'}});if(!row)return false;
 let delivered=false;try{await send(parsePharmacyEvent(row.event));delivered=true;}catch{/* retry with bounded backoff */}
 const ended=new Date(Math.max(+now,Date.now()));
 await c.updateOne({_id:row._id,status:'PENDING',leaseToken:token},{$set:{status:delivered?'PUBLISHED':row.attempts>=12?'DEAD':'PENDING',publishedAt:delivered?ended:null,lastError:delivered?null:'PUBLISH_FAILED',leaseToken:null,leaseUntil:new Date(0),nextAttemptAt:new Date(+ended+Math.min(300000,1000*2**Math.min(row.attempts,8)))}},{writeConcern:{w:'majority'}});
 return true;
}
export async function replayPharmacyEvent(db:Db,facilityId:string,eventId:string){if(!/^[a-f0-9]{24}$/.test(facilityId)||!/^[a-f0-9]{24}$/.test(eventId))throw Error('INVALID_ID');const result=await rows(db).updateOne({_id:eventId,'event.facilityId':facilityId,status:{$in:['DEAD','PUBLISHED']}},{$set:{status:'PENDING',attempts:0,nextAttemptAt:new Date(),leaseUntil:new Date(0),leaseToken:null,publishedAt:null,lastError:null}},{writeConcern:{w:'majority'}});return result.modifiedCount===1;}
