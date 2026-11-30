import {createHash} from 'node:crypto';
import type {Connection} from 'mongoose';
import {parsePharmacyEvent,type PharmacyDispensedEvent} from '@shms/clinical-events/pharmacy';
type Db=NonNullable<Connection['db']>;
interface Inbox {_id:string;hash:string;facilityId:string;status:'PENDING'|'PROCESSED';receivedAt:Date;processedAt:Date|null}
export class PharmacyInboxConflict extends Error {constructor(){super('PHARMACY_INBOX_CONFLICT');}}
export async function receivePharmacyEvent(db:Db,raw:PharmacyDispensedEvent,complete:(event:PharmacyDispensedEvent)=>Promise<void>):Promise<'PROCESSED'|'REPLAYED'>{
 if(db.databaseName!=='shms_clinical')throw Error('WRONG_DATABASE');const event=parsePharmacyEvent(raw),hash=createHash('sha256').update(JSON.stringify(event)).digest('hex'),c=db.collection<Inbox>('pharmacy_event_inbox');
 const verify=(prior:Inbox)=>{if(prior.hash!==hash||prior.facilityId!==event.facilityId)throw new PharmacyInboxConflict();};
 let prior=await c.findOne({_id:event.eventId});
 if(!prior){try{await c.insertOne({_id:event.eventId,hash,facilityId:event.facilityId,status:'PENDING',receivedAt:new Date(),processedAt:null},{writeConcern:{w:'majority'}});}catch(e){if(typeof e!=='object'||e===null||!('code'in e)||e.code!==11000)throw e;}prior=await c.findOne({_id:event.eventId});}
 if(!prior)throw Error('PHARMACY_INBOX_UNAVAILABLE');verify(prior);if(prior.status==='PROCESSED')return 'REPLAYED';
 // Existing S3 fence operation is idempotent; a crash after completion but before receipt is replay-safe.
 await complete(event);const done=await c.updateOne({_id:event.eventId,hash,status:'PENDING'},{$set:{status:'PROCESSED',processedAt:new Date()}},{writeConcern:{w:'majority'}});if(done.modifiedCount===1)return 'PROCESSED';const after=await c.findOne({_id:event.eventId});if(!after||after.status!=='PROCESSED')throw Error('PHARMACY_INBOX_UNAVAILABLE');verify(after);return 'REPLAYED';
}
