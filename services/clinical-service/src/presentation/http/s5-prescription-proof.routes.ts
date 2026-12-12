import {json, type Express} from 'express';
import {registerS5DispenseLock} from './s5-dispense-lock.routes.js';
import {admissionDays,canAdmitPrescription} from '../../domain/prescription-admission.policy.js';
import {timingSafeEqual} from 'node:crypto';
import mongoose,{Types} from 'mongoose';
import {PrescriptionModel,type PrescriptionDocument} from '../../infrastructure/database/mongoose/models/prescription.model.js';
import {hashSignedPrescription} from '../../infrastructure/database/mongoose/prescription-signature-data.js';
/** Read only. Not a dispense authorization or revocation fence. */
export function registerS5PrescriptionProof(app:Express){
 const days=admissionDays(process.env.PHARMACY_RX_MAX_AGE_DAYS);
 const secret=process.env.PHARMACY_S3_PROOF_KEY?.trim();
 if(!secret)return;
 if(!/^[a-f0-9]{64}$/i.test(secret)||[process.env.CLINICAL_S5_SHARED_KEY,process.env.IAM_S3_SHARED_KEY].some(k=>k?.toLowerCase()===secret.toLowerCase()))throw Error('INVALID_PHARMACY_S3_PROOF_KEY');
 if(process.env.NODE_ENV!=='production')registerS5DispenseLock(app,secret);

 app.post('/internal/s5/prescription-queue',json({limit:'4kb',strict:true}),async(q,r)=>{
  const key=q.get('x-shms-service-key')??'';
  if(!/^[a-f0-9]{64}$/i.test(key)||!timingSafeEqual(Buffer.from(key,'hex'),Buffer.from(secret,'hex'))){r.status(401).json({error:{code:'INTERNAL_CALLER_UNAUTHORIZED'}});return;}
  const b=q.body,validId=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{24}$/.test(x);
  if(!q.is('application/json')||!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['facilityId','q','after','limit'].includes(k))||!validId(b.facilityId)||b.after!==undefined&&!validId(b.after)||typeof b.q!=='string'||b.q.length>100||/[\x00-\x1f\x7f]/.test(b.q)||!Number.isSafeInteger(b.limit)||b.limit<1||b.limit>50){r.status(400).json({error:{code:'INVALID_BODY'}});return;}
  const db=mongoose.connection.db;if(!db||db.databaseName!=='shms_clinical'){r.status(503).json({error:{code:'CLINICAL_UNAVAILABLE'}});return;}
  try{
   const facilityId=new Types.ObjectId(b.facilityId),filter:Record<string,unknown>={facilityId,status:'SIGNED',demoOnly:false,validUntil:null};
   if(b.after)filter._id={$gt:new Types.ObjectId(b.after)};
   if(b.q.trim()){const term=b.q.trim(),pattern=term.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),rx=new RegExp(pattern,'i');const or:Record<string,unknown>[]=[{prescriptionNo:rx},{'signature.patientSnapshot.fullName':rx},{'signature.patientSnapshot.patientCode':rx}];if(validId(term)){const x=new Types.ObjectId(term);or.push({_id:x},{patientId:x},{doctorId:x},{visitId:x});}filter.$or=or;}
   const rows=await db.collection<PrescriptionDocument>('prescriptions').find(filter,{maxTimeMS:4000}).sort({_id:1}).limit(b.limit+1).toArray();
   const scanned=rows.slice(0,b.limit),items=[];
   for(const p of scanned){try{if(!canAdmitPrescription(p.signedAt,new Date(),days)||p.revocation!==undefined||p.revokedAt!==null||p.revokeReason!==null||!p.signedAt||!p.signedBy||!p.signedBy.equals(p.doctorId)||!p.signature||p.signedAt.getTime()!==p.updatedAt.getTime()||!p.items.length||p.items.some(i=>i.drugSnapshot.catalogSource!=='S5'||i.unit!==i.drugSnapshot.baseUnit)||hashSignedPrescription(p)!==p.signature.contentHash)continue;await new PrescriptionModel(p).validate();}catch{continue;}
    if(await db.collection('prescription_pharmacy_fences').findOne({_id:p._id,facilityId,status:{$in:['LOCKED','DISPENSED']}},{projection:{_id:1}}))continue;
    if(!p.signature||!p.signedAt)continue;
    items.push({id:p._id.toHexString(),visitId:p.visitId.toHexString(),facilityId:b.facilityId,prescriptionNo:p.prescriptionNo,patientId:p.patientId.toHexString(),doctorId:p.doctorId.toHexString(),patientName:p.signature.patientSnapshot.fullName,patientCode:p.signature.patientSnapshot.patientCode,signedAt:p.signedAt.toISOString(),items:p.items.map(i=>({drugId:i.drugId.toHexString(),name:i.drugSnapshot.displayName,quantity:i.prescribedQuantity.toString(),unit:i.unit,dose:i.dose.toString(),frequency:i.frequency,instruction:i.instruction}))});
   }
   r.json({data:{items,nextAfter:rows.length>b.limit?scanned[scanned.length-1]!._id.toHexString():null}});
  }catch{r.status(503).json({error:{code:'PRESCRIPTION_QUEUE_UNAVAILABLE'}});}
 });
 app.post('/internal/s5/prescription-proof',json({limit:'4kb',strict:true}),async(q,r)=>{
  const key=q.get('x-shms-service-key')??'';
  if(!/^[a-f0-9]{64}$/i.test(key)||!timingSafeEqual(Buffer.from(key,'hex'),Buffer.from(secret,'hex'))){r.status(401).json({error:{code:'INTERNAL_CALLER_UNAUTHORIZED'}});return;}
  const b=q.body;
  if(!q.is('application/json')||!b||Array.isArray(b)||typeof b!=='object'||Object.keys(b).length!==2||![b.facilityId,b.prescriptionId].every(v=>typeof v==='string'&&/^[a-f0-9]{24}$/.test(v))){r.status(400).json({error:{code:'INVALID_BODY'}});return;}
  const db=mongoose.connection.db;
  if(!db||db.databaseName!=='shms_clinical'){r.status(503).json({error:{code:'CLINICAL_UNAVAILABLE'}});return;}
  try{
   const p=await db.collection<PrescriptionDocument>('prescriptions').findOne({_id:new Types.ObjectId(b.prescriptionId),facilityId:new Types.ObjectId(b.facilityId)},{maxTimeMS:2000});
   if(!p){r.status(404).json({error:{code:'PRESCRIPTION_NOT_FOUND'}});return;}
   if(!canAdmitPrescription(p.signedAt,new Date(),days)||p.status!=='SIGNED'||p.demoOnly!==false||p.revocation!==undefined||p.revokedAt!==null||p.revokeReason!==null||!p.signedAt||!p.signedBy||!p.signedBy.equals(p.doctorId)||!p.signature||p.signedAt.getTime()!==p.updatedAt.getTime()||!p.items.length||p.items.some(i=>i.drugSnapshot.catalogSource!=='S5'||i.unit!==i.drugSnapshot.baseUnit)||hashSignedPrescription(p)!==p.signature.contentHash){r.status(409).json({error:{code:'PRESCRIPTION_NOT_ELIGIBLE'}});return;}
   await new PrescriptionModel(p).validate();
   r.json({data:{contractVersion:1,facilityId:p.facilityId.toHexString(),prescriptionId:p._id.toHexString(),patientId:p.patientId.toHexString(),visitId:p.visitId.toHexString(),prescriptionNo:p.prescriptionNo,status:p.status,version:p.version,contentHash:p.signature.contentHash,demoOnly:p.demoOnly,items:p.items.map(i=>({itemId:i.itemId,drugId:i.drugId.toHexString(),quantity:i.prescribedQuantity.toString(),unit:i.unit,catalogSource:i.drugSnapshot.catalogSource}))}});
  }catch{r.status(503).json({error:{code:'PRESCRIPTION_PROOF_UNAVAILABLE'}});}
 });
}
