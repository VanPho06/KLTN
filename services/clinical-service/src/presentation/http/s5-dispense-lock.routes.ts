import {json,type Express} from 'express';
import {admissionDays,canAdmitPrescription} from '../../domain/prescription-admission.policy.js';
import {timingSafeEqual} from 'node:crypto';
import mongoose,{Types} from 'mongoose';
import {hashSignedPrescription} from '../../infrastructure/database/mongoose/prescription-signature-data.js';
import {PrescriptionModel,type PrescriptionDocument} from '../../infrastructure/database/mongoose/models/prescription.model.js';
// Separate durable fence; never mutate the signed prescription or its hash.
export function registerS5DispenseLock(app:Express,secret:string){
 const days=admissionDays(process.env.PHARMACY_RX_MAX_AGE_DAYS);
 app.post(['/internal/s5/dispense-lock','/internal/s5/dispense-complete','/internal/s5/dispense-unlock'],json({limit:'4kb',strict:true}),async(q,r)=>{
  const key=q.get('x-shms-service-key')??'';
  if(!/^[a-f0-9]{64}$/i.test(key)||!timingSafeEqual(Buffer.from(key,'hex'),Buffer.from(secret,'hex'))){r.status(401).json({error:{code:'INTERNAL_CALLER_UNAUTHORIZED'}});return;}
  const b=q.body;if(!q.is('application/json')||!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==4||![b.facilityId,b.prescriptionId,b.reservationId].every(v=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v))||typeof b.contentHash!=='string'||!/^[a-f0-9]{64}$/.test(b.contentHash)){r.status(400).json({error:{code:'INVALID_BODY'}});return;}
  const db=mongoose.connection.db;if(!db||db.databaseName!=='shms_clinical'){r.status(503).json({error:{code:'CLINICAL_UNAVAILABLE'}});return;}
  try{const result=await mongoose.connection.transaction(async session=>{
   const _id=new Types.ObjectId(b.prescriptionId),facilityId=new Types.ObjectId(b.facilityId),reservationId=new Types.ObjectId(b.reservationId),complete=q.path.endsWith('dispense-complete'),unlock=q.path.endsWith('dispense-unlock');
   const p=await db.collection<PrescriptionDocument>('prescriptions').findOne({_id,facilityId},{session});
   if(!p)return null;
   const locks=db.collection('prescription_pharmacy_fences'), tombstones=db.collection('prescription_pharmacy_cancelled');
   const guard=await locks.findOneAndUpdate({_id},{$setOnInsert:{facilityId},$inc:{fence:1}},{session,upsert:true,returnDocument:'after'});
   if(!guard||!guard.facilityId.equals(facilityId))return null;
   const cancelled=await tombstones.findOne({_id:reservationId},{session});
   if(cancelled){if(!unlock||!cancelled.facilityId.equals(facilityId)||!cancelled.prescriptionId.equals(_id)||cancelled.contentHash!==b.contentHash)return null;return {reservationId:b.reservationId,contentHash:b.contentHash,status:'UNLOCKED'};}
   if(unlock){
    if(!p.signature||p.signature.contentHash!==b.contentHash)return null;
    if(guard.reservationId&&!guard.reservationId.equals(reservationId)){
     // This reservation never owned the existing fence. Tombstone only its ID; preserve the other owner.
     await tombstones.insertOne({_id:reservationId,facilityId,prescriptionId:_id,contentHash:b.contentHash,createdAt:new Date()},{session});
     return {reservationId:b.reservationId,contentHash:b.contentHash,status:'UNLOCKED'};
    }
    if(guard.reservationId&&(guard.contentHash!==b.contentHash||guard.status!=='LOCKED'))return null;
    if(!guard.reservationId&&guard.status==='DISPENSED')return null;
    await tombstones.insertOne({_id:reservationId,facilityId,prescriptionId:_id,contentHash:b.contentHash,createdAt:new Date()},{session});
    await locks.updateOne({_id},{$unset:{reservationId:'',contentHash:''},$set:{status:'UNLOCKED',updatedAt:new Date()}},{session});
    return {reservationId:b.reservationId,contentHash:b.contentHash,status:'UNLOCKED'};
   }
   if(!guard.reservationId&&!canAdmitPrescription(p.signedAt,new Date(),days))return null;
   if(p.status!=='SIGNED'||p.demoOnly!==false||!p.signature||p.signature.contentHash!==b.contentHash||hashSignedPrescription(p)!==b.contentHash||!p.items.length||p.items.some(i=>i.drugSnapshot.catalogSource!=='S5'))return null;
   await new PrescriptionModel(p).validate();
   if(!guard||!guard.facilityId.equals(facilityId)||guard.reservationId&&!guard.reservationId.equals(reservationId)||guard.contentHash&&guard.contentHash!==b.contentHash||complete&&!guard.reservationId)return null;
   const status=complete||guard.status==='DISPENSED'?'DISPENSED':'LOCKED';
   await locks.updateOne({_id},{$set:{reservationId,contentHash:b.contentHash,status,updatedAt:new Date()}},{session});
   return {reservationId:b.reservationId,contentHash:b.contentHash,status};
  },{readConcern:{level:'snapshot'},writeConcern:{w:'majority'},readPreference:'primary'});
  if(!result){r.status(409).json({error:{code:'PRESCRIPTION_LOCK_CONFLICT'}});return;}r.json({data:result});
  }catch{r.status(503).json({error:{code:'PRESCRIPTION_LOCK_UNAVAILABLE'}});}
 });
}
