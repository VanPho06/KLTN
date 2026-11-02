import 'dotenv/config';
import mongoose from 'mongoose';
import { connectClinicalDatabase } from '../../infrastructure/database/mongoose/connection.js';
async function main() {
  const uri=process.env.MONGODB_URI;
  if(!uri)throw new Error('Thiếu MONGODB_URI');
  await connectClinicalDatabase(uri);
  const db=mongoose.connection.db;
  if(!db || db.databaseName!=='shms_clinical')throw new Error('Phải kết nối shms_clinical');
  await db.collection('journey_clinical_plans').createIndex(
    {facilityId:1,visitId:1},{unique:true,name:'uq_journey_clinical_plan_facility_visit'},
  );
  console.log('Journey Clinical Plan index OK');
}
main().catch((e:unknown)=>{
  console.error('JOURNEY_PLAN_INDEX_FAILED',e instanceof Error?e.name:'UnknownError');
  process.exitCode=1;
}).finally(()=>mongoose.disconnect());
