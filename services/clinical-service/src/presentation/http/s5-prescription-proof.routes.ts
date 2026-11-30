import {json, type Express} from 'express';
import {registerS5DispenseLock} from './s5-dispense-lock.routes.js';
import {timingSafeEqual} from 'node:crypto';
import mongoose,{Types} from 'mongoose';
import {PrescriptionModel,type PrescriptionDocument} from '../../infrastructure/database/mongoose/models/prescription.model.js';
import {hashSignedPrescription} from '../../infrastructure/database/mongoose/prescription-signature-data.js';
/** Read only. Not a dispense authorization or revocation fence. */
export function registerS5PrescriptionProof(app:Express){
 const secret=process.env.PHARMACY_S3_PROOF_KEY?.trim();
 if(!secret)return;
 if(!/^[a-f0-9]{64}$/i.test(secret)||[process.env.CLINICAL_S5_SHARED_KEY,process.env.IAM_S3_SHARED_KEY].some(k=>k?.toLowerCase()===secret.toLowerCase()))throw Error('INVALID_PHARMACY_S3_PROOF_KEY');
 if(process.env.NODE_ENV!=='production')registerS5DispenseLock(app,secret);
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
   if(p.status!=='SIGNED'||p.demoOnly!==false||p.revocation!==undefined||p.revokedAt!==null||p.revokeReason!==null||!p.signedAt||!p.signedBy||!p.signedBy.equals(p.doctorId)||!p.signature||p.signedAt.getTime()!==p.updatedAt.getTime()||!p.items.length||p.items.some(i=>i.drugSnapshot.catalogSource!=='S5'||i.unit!==i.drugSnapshot.baseUnit)||hashSignedPrescription(p)!==p.signature.contentHash){r.status(409).json({error:{code:'PRESCRIPTION_NOT_ELIGIBLE'}});return;}
   await new PrescriptionModel(p).validate();
   r.json({data:{contractVersion:1,facilityId:p.facilityId.toHexString(),prescriptionId:p._id.toHexString(),patientId:p.patientId.toHexString(),visitId:p.visitId.toHexString(),prescriptionNo:p.prescriptionNo,status:p.status,version:p.version,contentHash:p.signature.contentHash,demoOnly:p.demoOnly,items:p.items.map(i=>({itemId:i.itemId,drugId:i.drugId.toHexString(),quantity:i.prescribedQuantity.toString(),unit:i.unit,catalogSource:i.drugSnapshot.catalogSource}))}});
  }catch{r.status(503).json({error:{code:'PRESCRIPTION_PROOF_UNAVAILABLE'}});}
 });
}
