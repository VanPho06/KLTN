import mongoose,{Types} from 'mongoose';
import {diagnosticOrderView,pendingDiagnosticOrderCount} from '../../infrastructure/database/mongoose/diagnostic-order-data.js';
import {diagnosticDraftReview} from '../../infrastructure/database/mongoose/diagnostic-draft-data.js';
import {loadVisitPrescriptions} from '../../infrastructure/database/mongoose/prescription-signature-data.js';
import {validateAndMapLatestSignedVersion,validateAndMapHistoricalSignedVersion} from '../../infrastructure/database/mongoose/clinical-signed-version-view.js';
import type {ClinicalRecordDocument} from '../../infrastructure/database/mongoose/models/clinical-record.model.js';
import type {ClinicalRecordVersionDocument} from '../../infrastructure/database/mongoose/models/clinical-record-version.model.js';
import type {DiagnosticOrderDocument} from '../../infrastructure/database/mongoose/models/diagnostic-order.model.js';
import type {DiagnosticResultProjectionDocument} from '../../infrastructure/database/mongoose/models/diagnostic-result-projection.document.js';
import type {CancellationRow} from '../../infrastructure/database/mongoose/diagnostic-cancellation.js';
import type {ClinicalContext} from '../../application/ports/clinical-context.port.js';
import {requireThat,CAP,type Binding,type SourceOrder,type Rx} from './visit-completion-evidence.protocol.js';
const hex=(v:unknown)=>v instanceof Types.ObjectId?v.toHexString():null;
export async function readClinicalCompletionEvidence(b:Binding){
 const connection=mongoose.connection,db=connection.db;requireThat(db?.databaseName==='shms_clinical');if(!db)throw Error('S3_UNAVAILABLE');
 return connection.transaction(async session=>{
  const where={facilityId:new Types.ObjectId(b.facilityId),visitId:new Types.ObjectId(b.visitId)};
  const opts={session,maxTimeMS:3000};const blockers=new Set<string>();
  const record=await db.collection<ClinicalRecordDocument>('clinical_records').findOne(where,opts);
  if(!record||hex(record._id)!==b.clinicalRecordId||hex(record.patientId)!==b.patientId||!['SIGNED','AMENDED'].includes(record.status))throw Error('RECORD_BINDING_MISMATCH');
  const versions=await db.collection<ClinicalRecordVersionDocument>('clinical_record_versions').find({...where,clinicalRecordId:record._id},opts).sort({versionNumber:1}).limit(101).toArray();
  requireThat(versions.length>0&&versions.length<=100&&versions[0]?.versionNumber===1&&hex(versions[0]?._id)===b.signedVersionId&&hex(versions[0]?.signedBy)===b.doctorId&&versions[0]?.signedAt.toISOString()===b.signedAt&&versions[0]?.amendmentOfVersionId===null,'SIGNATURE_CHAIN_MISMATCH');
  for(let i=0;i<versions.length;i++){const v=versions[i]!;requireThat(v.versionNumber===i+1&&(i===0||hex(v.amendmentOfVersionId)===hex(versions[i-1]!._id)),'SIGNATURE_CHAIN_MISMATCH');if(i===versions.length-1)await validateAndMapLatestSignedVersion(v,record);else await validateAndMapHistoricalSignedVersion(v,record);}
  // Existing validation helpers need only scope/record identity; no caller role is synthesized for public authorization.
  // Only fields used by the existing read/validation helpers are populated; do not use this context for writes or authentication.
  const c:ClinicalContext={actor:{facilityId:b.facilityId,staffId:b.doctorId,accountId:b.requesterAccountId},visit:{id:b.visitId,facilityId:b.facilityId,patientId:b.patientId,doctorId:b.doctorId,visitCode:'internal-evidence',roomId:'',mode:'IN_PERSON',status:b.visitStatus,version:b.visitVersion,serviceDate:'',timeZone:'',patientSnapshot:{patientCode:'',fullName:''}}};
  const draft=await diagnosticDraftReview(db,c,b.clinicalRecordId,session);
  if(draft.hasPendingDraft)blockers.add('DIAGNOSTIC_DRAFT_PENDING');
  if(await pendingDiagnosticOrderCount(db,c,b.clinicalRecordId,session)>0)blockers.add('DIAGNOSTIC_RESULT_PENDING');
  const rawOrders=await db.collection<DiagnosticOrderDocument>('diagnostic_orders').find(where,opts).limit(CAP+1).toArray();
  const projections=await db.collection<DiagnosticResultProjectionDocument>('diagnostic_result_projections').find(where,opts).limit(CAP+1).toArray();
  const cancellations=await db.collection<CancellationRow>('diagnostic_cancellations').find(where,opts).limit(CAP+1).toArray();
  requireThat([rawOrders,projections,cancellations].every(a=>a.length<=CAP),'EVIDENCE_LIMIT');
  const known=new Set<string>(),orders:SourceOrder[]=[];const pair=(o:string,i:string)=>o+':'+i;
  for(const row of rawOrders){
   const v=await diagnosticOrderView(row,c);requireThat(v.clinicalRecordId===b.clinicalRecordId&&v.doctorId===b.doctorId,'DIAGNOSTIC_ORDER_SCOPE');
   const items:SourceOrder['items']=[];
   for(const i of v.items){const k=pair(v.orderId,i.itemId);requireThat(!known.has(k),'DUPLICATE_ITEM');known.add(k);
    const pp=projections.filter(p=>hex(p.orderId)===v.orderId&&p.orderItemId===i.itemId),cc=cancellations.filter(p=>hex(p.orderId)===v.orderId&&p.orderItemId===i.itemId);
    requireThat(pp.length<=1&&cc.length<=1&&[...pp,...cc].every(p=>hex(p.patientId)===b.patientId&&hex(p.doctorId)===b.doctorId),'DIAGNOSTIC_SCOPE');
    const p=pp[0],cancel=cc[0];if(cancel?.status==='REQUESTED')blockers.add('DIAGNOSTIC_CANCEL_PENDING');
    if(cancel?.status==='CANCELLED'){requireThat(!p&&cancel.proof!==null,'DIAGNOSTIC_CANCEL_MISMATCH');items.push({itemId:i.itemId,serviceId:i.serviceId,resolution:'CANCELLED',resultVersionId:null,resultHash:null,cancellationId:hex(cancel._id),settlementStatus:cancel.settlementStatus});}
    else if(p?.status==='RELEASED'){items.push({itemId:i.itemId,serviceId:i.serviceId,resolution:'RELEASED',resultVersionId:p.resultVersionId,resultHash:p.contentHash,cancellationId:null,settlementStatus:null});}
    else items.push({itemId:i.itemId,serviceId:i.serviceId,resolution:'PENDING',resultVersionId:null,resultHash:null,cancellationId:null,settlementStatus:null});
   }
   orders.push({orderId:v.orderId,contentHash:v.contentHash,items});
  }
  requireThat(known.size<=CAP&&[...projections,...cancellations].every(x=>known.has(pair(hex(x.orderId)??'',x.orderItemId))),'DIAGNOSTIC_ORPHAN');
  const chain=await loadVisitPrescriptions(db,c,b.clinicalRecordId,session);const prescriptions:Rx[]=[];
  for(const p of chain){requireThat(hex(p.patientId)===b.patientId&&hex(p.doctorId)===b.doctorId,'PRESCRIPTION_SCOPE');
   const fence=await db.collection('prescription_pharmacy_fences').findOne({_id:p._id},opts);
   if(fence)requireThat(hex(fence.facilityId)===b.facilityId,'PRESCRIPTION_FENCE_SCOPE');
   const status=fence?.status??'NONE';requireThat(['NONE','LOCKED','DISPENSED','UNLOCKED'].includes(status),'PRESCRIPTION_FENCE_STATUS');
   prescriptions.push({id:p._id.toHexString(),status:p.status,version:p.version,contentHash:p.signature?.contentHash??null,demoOnly:p.demoOnly,itemCount:p.items.length,fenceStatus:status as Rx['fenceStatus'],fenceReservationId:hex(fence?.reservationId),fenceHash:typeof fence?.contentHash==='string'?fence.contentHash:null});
  }
  return {blockers:[...blockers],orders,prescriptions};
 },{readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000});
}
