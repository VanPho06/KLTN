import {Types,type Connection} from 'mongoose';
import type {ClinicalRecordDocument} from './models/clinical-record.model.js';
import type {ClinicalRecordVersionDocument} from './models/clinical-record-version.model.js';
import type {PrescriptionDocument} from './models/prescription.model.js';
import {validateAndMapLatestSignedVersion} from './clinical-signed-version-view.js';
import {signedPrescriptionView,revokedPrescriptionView} from './prescription-signature-data.js';
import {jsonResult,type PatientHistoryRepository,type HistoryRequest} from '../../../application/ports/patient-history.port.js';
import {missing,unavailable,pageResult,owns,canReadClinical,canReadPrescription,READABLE_CLINICAL_STATUSES,READABLE_PRESCRIPTION_STATUSES,type PatientScope} from '../../../domain/patient-history.policy.js';
export class MongoPatientHistoryRepository implements PatientHistoryRepository {
 constructor(private readonly connection:Connection){}
 async read(c:PatientScope,r:HistoryRequest){
  const db=this.connection.db;if(!db||db.databaseName!=='shms_clinical')throw unavailable();
  const scope={facilityId:new Types.ObjectId(c.facilityId),patientId:new Types.ObjectId(c.patientId)};
  const filter={...scope,...(r.id?{_id:new Types.ObjectId(r.id)}:{}),...(r.query.visitId?{visitId:new Types.ObjectId(r.query.visitId)}:{})};
  const opt={readPreference:'primary',readConcern:{level:'snapshot'},writeConcern:{w:'majority'},maxCommitTimeMS:5000} as const;
  return this.connection.transaction(async s=>{
   const opts={session:s,maxTimeMS:5000},records=db.collection<ClinicalRecordDocument>('clinical_records');
   if(r.kind==='records'){
    const rows=await records.find({...filter,status:{$in:[...READABLE_CLINICAL_STATUSES]}},opts).sort({signedAt:-1,_id:-1}).skip(r.id?0:(r.query.page-1)*r.query.limit).limit(r.id?1:r.query.limit+1).toArray();
    if(r.id&&!rows.length)throw missing();
    const items=[];
    for(const record of rows.slice(0,r.id?1:r.query.limit+1)){
     if(!record.latestSignedVersionId||!owns(c,String(record.facilityId),String(record.patientId))||!canReadClinical(record.status)||(r.id&&String(record._id)!==r.id)||(r.query.visitId&&String(record.visitId)!==r.query.visitId))throw unavailable();
     const v=await db.collection<ClinicalRecordVersionDocument>('clinical_record_versions').findOne({...scope,_id:record.latestSignedVersionId,clinicalRecordId:record._id,visitId:record.visitId},opts);if(!v)throw unavailable();
     const signed=await validateAndMapLatestSignedVersion(v,record);
     const summary={id:String(record._id),visitId:signed.visitId,signedAt:signed.signedAt,versionNumber:signed.versionNumber,status:record.status,diagnoses:signed.diagnoses.map(({code,text,type})=>({code,text,type}))};
     items.push(r.id?{...summary,patient:{patientCode:c.patientCode,fullName:c.fullName},assessment:signed.contentSnapshot.assessment,plan:signed.contentSnapshot.plan,followUp:signed.contentSnapshot.followUp}:summary);
    }
    return jsonResult(r.id?items[0]:pageResult(items,r.query));
   }
   if(r.kind!=='prescriptions')throw missing();
   const rows=await db.collection<PrescriptionDocument>('prescriptions').find({...filter,status:{$in:[...READABLE_PRESCRIPTION_STATUSES]}},opts).sort({signedAt:-1,_id:-1}).skip(r.id?0:(r.query.page-1)*r.query.limit).limit(r.id?1:r.query.limit+1).toArray();
   if(r.id&&!rows.length)throw missing();const items=[];
   for(const row of rows){
    if(!owns(c,String(row.facilityId),String(row.patientId))||!canReadPrescription(row.status)||(r.id&&String(row._id)!==r.id)||(r.query.visitId&&String(row.visitId)!==r.query.visitId))throw unavailable();
    const record=await records.findOne({...scope,_id:row.clinicalRecordId,visitId:row.visitId},opts);if(!record)throw unavailable();
    const readScope={actor:{facilityId:c.facilityId},visit:{id:String(row.visitId),patientId:c.patientId}};
    const v=row.status==='SIGNED'?await signedPrescriptionView(row,readScope,String(record._id)):await revokedPrescriptionView(row,readScope,String(record._id));
    const base={id:v.id,visitId:v.visitId,prescriptionNo:v.prescriptionNo,status:v.status,signedAt:v.signedAt,demoOnly:v.demoOnly,revokedAt:v.revokedAt,replaces:v.replacement?.sourcePrescriptionId??null};
    items.push(r.id?{...base,patient:{patientCode:v.signature.patientSnapshot.patientCode,fullName:v.signature.patientSnapshot.fullName},diagnoses:v.signature.diagnoses.map(({code,text,type})=>({code,text,type})),items:v.items.map(i=>({displayName:i.drugSnapshot.displayName,strength:i.drugSnapshot.strength,dosageForm:i.drugSnapshot.dosageForm,dose:i.dose,doseUnit:i.doseUnit,route:i.route,frequency:i.frequency,timesOfDay:i.timesOfDay,durationDays:i.durationDays,prescribedQuantity:i.prescribedQuantity,unit:i.unit,instruction:i.instruction}))}:base);
   }
   return jsonResult(r.id?items[0]:pageResult(items,r.query));
  },opt);
 }
}
